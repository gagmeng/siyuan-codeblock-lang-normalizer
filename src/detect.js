/*
 * siyuan-codeblock-lang-normalizer — language detection
 *
 * Infers the most likely language of a code block from its text. Pure module:
 * the host's highlight.js instance (`window.hljs` in SiYuan) is injected, so
 * the same code runs in the browser and in Node tests.
 *
 * Strategy:
 *   1. Unmistakable formats are settled by rules (JSON, Mermaid, XML/HTML
 *      prolog, diff, LaTeX, compiler / objdump output, linker scripts, shell,
 *      CMake, Makefile, Dockerfile, ARM / x86 assembly).
 *   2. What is left is scored with highlight.js relevance over a fixed
 *      candidate set. A candidate only takes part when its own guard matches
 *      (Go needs `func`/`package`/`:=`, Rust needs `fn`/`let mut`, …), which
 *      stops C-like languages from stealing each other's blocks. C is the
 *      fallback candidate and receives an evidence bonus for C constructs.
 *   3. Low-confidence blocks are left untouched (`lang: ""`) unless the text
 *      is clearly not source code (→ "plaintext").
 *
 * `detect(code, hljs)` → {lang, reason, score, runnerUp}
 *   lang === ""             the language could not be determined (keep the block)
 *   lang === "plaintext"    the text is plain text / tool output
 */
(function (root, factory) {
    if (typeof module === "object" && module.exports) {
        module.exports = factory(require("./core.js"));
    } else {
        root.CBNDetect = factory(root.CBNCore);
    }
})(typeof globalThis !== "undefined" ? globalThis : this, function (core) {
    "use strict";

    var MIN_SCORE = 3;      // minimum relevance for a scored language to count
    var MAX_SAMPLE = 8000;  // only the head of very long blocks is scored
    var MAX_YAML_LINES = 60;

    // NBSP & friends: copied snippets are full of them; treat as plain spaces
    function normSpaces(s) {
        return s.replace(/[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g, " ");
    }

    function trim(s) {
        return s.replace(/^\s+|\s+$/g, "");
    }

    function countOf(text, re) {
        var m = text.match(re);
        return m ? m.length : 0;
    }

    function result(lang, reason, score, runnerUp) {
        return {lang: lang, reason: reason, score: score || 0, runnerUp: runnerUp || ""};
    }

    var HAS_LETTER = /[A-Za-z]/;
    var HAS_WORD4 = /[A-Za-z_]{4,}/;
    var HAS_WORD8 = /[A-Za-z_]{8,}/;

    /* ------------------------------------------------------------------ */
    /* Rule layer                                                          */
    /* ------------------------------------------------------------------ */

    // SiYuan / gcc / ld / objdump diagnostics, size tables, objdump dumps.
    var RE_ERROR = /^(?:[\w./\\-]+:\d+(?::\d+)?:\s*)?(?:fatal\s+)?(?:error|warning|note|info):\s/i;
    var RE_WARNING = /^[\w./\\-]+:\d+(?::\d+)?:\s*warning:/i;
    var RE_OBJDUMP = /^\s*Contents of section\s+\S+:\s*$/m;
    var RE_HEXDUMP = /^\s*[0-9a-f]{8}\s+(?:[0-9a-f]{2,8}\s+){2,}/im;
    var RE_SIZE_TABLE = /^\s*(?:\.(?:text|data|bss|rodata|ramfunc|isr_vector|noinit)\b|\S+\.o\b)\s+(?:0x[0-9a-f]+\s+){2,}(?:\S+)?\s*$/im;
    var RE_LOAD_ADDR = /load address 0x[0-9a-f]+/i;
    var RE_LD_ERROR = /^(?:ld|ld\.lld|ld\.bfd|collect2|ld returned)\b[^\n]*error:/i;
    var RE_ASM_SRC_LINE = /^\s*(?:\S+\.[ch]|startup\.s)\b.*:\d+:\s*/i;
    var RE_NOTE_QUOTE = /:\s*n?:?\s*'#[a-z]+[^']*'\s*$/i;

    // GNU ld linker script.
    var RE_LD_SECTIONS = /\bSECTIONS\s*\{/;
    var RE_LD_MEMORY = /\bMEMORY\s*\{/;
    var RE_LD_CMD = /\b(?:PROVIDE(?:_HIDDEN)?|ASSERT|KEEP|ALIGN|ADDR|SIZEOF|LENGTH|ORIGIN|ABSOLUTE|DEFINED|LOADADDR)\s*\(/;
    var RE_LD_MEMLINE = /^\s*[A-Z][A-Z0-9_]*\s*\((?:rx|rwx|xr|r|w|x|rxi|r!x|!rx)\)\s*:/m;
    var RE_LD_ASSIGN_DOT = /^\s*(?:\.|\w+)\s*=\s*(?:ALIGN|\.\s*\+|\.\s*;|ORIGIN|LENGTH|ABSOLUTE|ADDR|\d|0x\()/m;
    var RE_LD_SECTION_LINE = /^\s*(?:\.[\w.]+(?:\.[\w*]+)*\s*(?:\([^)]*\)\s*)?(?::|\s+0x[0-9a-fA-F]+)|\*\([^)]*\)|}\s*>\s*[A-Z]\w*\s*(?:AT>\s*\w+)?\s*$)/m;

    // ARM assembly.
    var RE_ARM_INSN = /^\s*(?:ldr|str|ldm|stm|ldrex|strex|movs?|adds?|subs?|push|pop|bx|bl|blx|msr|mrs|bic|orr|ands?|eors?|cmp|tst|cpsid|cpsie|isb|dsb|dmb|nop|svc|bkpt|wfi|wfe|sev|ldmia|stmdb|ldmdb|stmia|mul|mla|umull|sdiv|udiv|rev|rbit|clz)\b\s+[^;]*$/i;
    var RE_ARM_COND = /\b(?:movs?|adds?|subs?|ldr|str|bx|bl|orrs?|bics?|ands?|eors?|cmp|ldm|stm|push|pop|adcs?|sbcs?|rsbs?|lsls?|lsrs?|msr|mrs)\s+(?:r\d+|sp|lr|pc|ip|fp|sl)\b/i;
    var RE_ARM_REGS = /\b(?:r[0-9]|r1[0-2]|sp|lr|pc|psp|msp|primask|basepri)\b/;
    var RE_ARM_DIRECTIVE = /^\s*(?:\.syntax|\.thumb|\.thumb_func|\.cpu|\.fpu|\.global|\.globl|\.type|\.size)\b/;
    var RE_ARM_BRACKET = /^\s*(?:push|pop)\s*\{\s*(?:r\d+|lr|pc|r1[0-2])[\w,\s-]*\}/i;
    // pasted ARM snippets sometimes glue the register: "movr3, #10" / "strr3, [r2, #4]"
    var RE_ARM_TYPO = /^\s*(?:mov|add|sub|cmp|ldr|str)(?:r\d+|sp|lr)(?:\s*,|\s*$)/i;
    // AArch64 (stp/ldp x29, x30, [sp, -32]!, ret, adrp, blr, ...).
    var RE_ARM64_INSN = /^\s*(?:stp|ldp|ldur|stur|mov|movz|movk|movn|adds?|subs?|adr|adrp|ret|retq|blr|br|b|bl|b\.(?:eq|ne|gt|lt|ge|le|hi|ls|cs|cc|mi|pl|vs|vc)|cbz|cbnz|tbnz|tbz|ldr|str|ldrb|strb|ldrh|strh|ldrsw|ldar|stlr|ldxr|stxr|cas\w*|ldadd\w*|stadd\w*|mrs|msr|dsb|dmb|isb|svc|nop|wfi|wfe|sev|yield|dmb|stp|ldp|csel|csinc|csinv|csneg|cset|cinc|ubfx|sbfx|bfi|bfxil|lsls?|lsrs?|asrs?|and|orr|eor|bic|orn|mvn|cmp|cmn|tst|mul|madd|msub|sdiv|udiv|sxt[wb]|uxt[wb]|rev|rbit|clz|fmov|fadd|fsub|fmul|fdiv|fcvt|scvtf|fcvtzs|vmov|vldr|vstr|vpush|vpop|ld1|st1|dup|movi|fmla|fmls|sqadd|uqadd)\b\s+[^;{}]*$/i;
    var RE_ARM64_REGS = /\b(?:x(?:[0-9]|[12][0-9]|30)|w(?:[0-9]|[12][0-9]|30)|sp|xzr|wzr|v\d+|q\d+|d\d+|s\d+|h\d+|b\d+|x29|x30)\b/i;
    var RE_ARM64_MEM = /\[\s*(?:sp|x(?:[0-9]|[12][0-9]|30)|w(?:[0-9]|[12][0-9]|30))\s*(?:,\s*[^\]]*)?\][!]?/i;
    // AT&T syntax x86/x86-64 (source, destination; %regs; $imm).
    var RE_AT_T_INSN = /^\s*(?:mov|movz|movs|lea|push|pop|call|callq|ret|retq|jmp|jmpq|je|jne|jz|jnz|jg|jl|jge|jle|ja|jb|cmp|cmpl|cmpq|test|add|addl|addq|sub|subl|subq|xor|xorl|xorq|and|andl|or|orl|not|neg|inc|dec|shl|shr|sar|sal|imul|mul|idiv|div|int|nop|leaveq?|cli|sti|hlt|iretq|syscall|sysret|cpuid|rdtsc|stosb|movsb|cmpsb|scasb|loop|endbr64|nopw|nopl)(?:[bwlq])?\s+[^\n]*%[a-z0-9]+/i;
    var RE_AT_T_HINT = /^\s*(?:mov|movz|movs|lea|add|sub|xor|and|or|cmp|test|push|pop|imul)\w*\s+(?:\$?-?(?:0x[0-9a-f]+|\d+|-?0x[0-9a-f]+)?\(?%[a-z0-9]+|\$0x[0-9a-f]+|-?0x[0-9a-f]+\(%[a-z]+\))/i;
    var RE_AT_T_IMPLICIT = /^\s*(?:leaveq?|retq?|nop|int\s+\$0x80|syscall|sysret|endbr64|hlt|iretq?)\s*$/i;

    // x86 assembly.
    var RE_X86_INSN = /^\s*(?:mov|movzx|movsx|lea|push|pop|call|ret|jmp|je|jne|jz|jnz|jg|jl|jge|jle|ja|jb|cmp|test|add|sub|xor|and|or|not|neg|inc|dec|shl|shr|sar|sal|imul|mul|idiv|div|int|nop|cli|sti|hlt|iret|iretq|syscall|sysret|cpuid|rdtsc|in|out|rep|stosb|movsb|cmpsb|scasb|loop)\b\s+[^;]*$/i;
    var RE_X86_PTR = /\b(?:dword|word|byte|qword)\s+ptr\b/i;
    var RE_X86_EAX = /\beax\b/i;

    // Shell.
    var RE_SHELL_CMD = /^\s*(?:#[^\n]*\n\s*)*[A-Za-z_][\w]*=\S*\s*$|^\s*(?:#[^\n]*\n\s*)*[A-Za-z_][\w]*(?:\[[^\]]+\])?=\(?[^\n]*\)?\s*$/m;
    var RE_SHELL_SUBST = /\$\([^)]+\)|\$\{[^}]+\}|\$\d\b/;
    var RE_SHELL_VAR = /\$\{?[A-Za-z_][A-Za-z0-9_]*\}?/;
    var RE_SHELL_CMDS = /\b(?:objcopy|objdump|readelf|nm|size|strip|addr2line|crc32|mklittlefs|mkfs\.\w+|truncate|shuf|dd|xxd|hexdump|chmod|chown|curl|wget|grep|sed|awk|cat|echo|printf|mkdir|rm|cp|mv|touch|head|tail|sort|uniq|cut|tee|make|cmake|ninja|python3?|pip3?|git|arm-none-eabi-\w+|xtensa-\w+-elf-\w+|tar|gzip|zip|unzip|ln|find|xargs|basename|dirname|realpath|sha256sum|md5sum|od|base64|xxd)\b/;
    var RE_SHELL_ASSIGN_PREFIX = /^\s*(?:export\s+|local\s+|readonly\s+)?[A-Za-z_][A-Za-z0-9_]*(?:\[[^\]]+\])?=[^\s=]|^\s*[A-Za-z_][A-Za-z0-9_]*=\s*$/m;
    // Command words that start a shell line (cross toolchains, flashing / debug
    // tools, package managers, build tools).
    var RE_SHELL_LINE_CMD = /^(?:sudo\s+)?(?:(?:arm-none-eabi-|xtensa-|riscv\d*-|aarch64-[\w-]+-|arm-[\w-]+-|x86_64-[\w-]+-)[\w-]+|gcc|g\+\+|cc|clang|ruby|python3?|openocd|st-flash|JLinkGDBServer|srec_cat(?:\.exe)?|xcode-select|ninja|make|cmake|apt(?:-get)?|yum|dnf|brew|gem|pip3?|npm|yarn|pnpm|go\s+(?:install|build|run|get|mod|test)|imgtool\.py|ceedling|trice|gdb|objcopy|objdump|readelf|addr2line|nm|size|strip|mklittlefs|truncate|shuf|crc32|echo|printf|export|source|chmod|mkdir|rm|cp|mv|touch|cat|ls|cd|dd|xxd|hexdump|grep|sed|awk|git|curl|wget|tar|gzip|zip|unzip|ln|find|xargs|ldd|lspci|lsusb|lsof|ulimit|env\b|ps\b|sh\b|bash\b|strace|dtruss|logger|journalctl|log\s+show|cpptesttrace|armcc|armclang|armlink|fromelf|qemu-[\w-]+|\/usr\/lib\/gcc|\/opt\/[\w.-]+|\.[\\\/][\w.\/-]+)[ \t]+\S|^(?:gcc|g\+\+|cc|cmake|make|ninja|ruby|gdb|openocd|st-flash|lsof|nproc|ls|clear|pwd)\s*$/;

    // CMake.
    var RE_CMAKE_STRONG = /^\s*(?:cmake_minimum_required|project|add_executable|add_library|target_link_libraries|target_include_directories|target_compile_options|target_compile_definitions|target_link_options|target_sources|add_subdirectory|find_package|find_library|find_program|add_custom_command|add_custom_target|add_compile_options|add_definitions|enable_testing|set_target_properties|install)\s*\(/m;
    var RE_CMAKE_WEAK_SAFE = /^\s*(?:set|list|string|message|option|foreach|function|macro|configure_file|set_source_files_properties)\s*\(/m;
    var RE_CMAKE_BLOCK = /^\s*(?:set|list|foreach|endforeach|if|elseif|else|endif|while|endwhile|function|endfunction|macro|endmacro|string|file|message|option|include|configure_file|set_source_files_properties)\s*\([^\n]*\)\s*$/m;
    // inline statement after a closing parenthesis: if(...)message(...)\nendif()
    var RE_CMAKE_INLINE = /^\s*(?:if|elseif|else|foreach|while)\s*\([^\n]*\)\s*(?:message|set|list|string|file|add_\w+|target_\w+|find_\w+|include|option)\s*\([^\n]*\)\s*$/m;
    // Variables CMake itself defines / sets (a shell script would not use these).
    var RE_CMAKE_SYSTEM_VAR = /\b(?:CMAKE_(?:C|CXX)_COMPILER|CMAKE_BUILD_TYPE|CMAKE_SYSTEM_NAME|CMAKE_SYSTEM_PROCESSOR|CMAKE_CURRENT_\w+|CMAKE_C_FLAGS|CMAKE_CXX_FLAGS|CMAKE_SOURCE_DIR|CMAKE_BINARY_DIR|PROJECT_NAME|PROJECT_SOURCE_DIR|PROJECT_BINARY_DIR)\b/;
    // FPGA constraint files (XDC / SDC): set_property ... [get_ports ...], create_clock -period.
    var RE_FPGA_CONSTRAINT = /^\s*(?:set_property|create_clock|set_false_path|set_input_delay|set_output_delay|create_generated_clock|set_max_delay|set_multicycle_path|get_ports|get_nets|get_cells|current_design)\b[^\n]*(?:\[(?:get_ports|get_nets|get_cells|get_pins|current_design|all_inputs|all_outputs)\b|\s-\w)/m;

    // Tcl / FPGA tool scripts: set/get/create/bind/proc with brackets or Tcl flags.
    var RE_TCL_LINE = /^\s*(?:set|gets|puts|expr|foreach|if|while|proc|return|source|list|lappend|incr|switch|catch|global|variable|upvar|uplevel|eval|exec|open|close|read|flush|after|dict)\s+/;
    var RE_TCL_BRACKET = /\[(?:get_ports|get_nets|get_cells|get_pins|get_clocks|get_attributes|get_property|get_objects|get_filesets|get_ips|get_bds|get_boards|get_parts|expr)\b[^\]]*\]/;
    var RE_QPROPERTY = /^\s*(?:set|get|add|remove|list|array|expr|incr|lappend|llength|puts|proc|if|elseif|else|foreach|while|for|switch|return|source|package)\b|\$\w+(?:\([^)]*\))?\s*$/m;

    // Makefile.
    var RE_MAKE_ASSIGN = /^(?:export\s+)?(?:CFLAGS|CXXFLAGS|LDFLAGS|ASFLAGS|CC|CXX|LD|AR|OBJCOPY|OBJDUMP|SIZE|CFILES|SRCS|OBJS|TARGET|all|%.o)\s*(?:[:+?]?=|\+=)/m;

    // Diff.
    var RE_DIFF_HEAD = /^(?:diff --git |--- \S+\n\+\+\+ \S+|@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@|\+\+\+ b\/\S+)/m;

    // LaTeX.
    var RE_LATEX = /\\documentclass\b|\\begin\{(?:document|equation|align|itemize|enumerate|tabular)\}|\\usepackage(?:\[[^\]]*\])?\{[^}]+\}/;

    // Text / tool output that is not source code of any language.
    var RE_TEXT_OUT = RE_ERROR;
    var RE_PKG_ERROR = /^(?:npm (?:ERR!|error|warn)|yarn (?:error|warning)|pnpm ERR_|error\[E\d+\]|Traceback \(most recent call last\):|\s+File "[^"]+", line \d+|panic:|Exception in thread|fatal: (?:not a git repository|Could not resolve host)|\[ERROR\]|\[WARNING\]|\[INFO\]|\$\s+\S)/m;
    var RE_TEXT_CALLED = /^\s*[A-Za-z_][\w.()]*\([^)]*\)\s+调用\s/;
    var RE_TEXT_COMMENT_LINE = /^\s*[;!]\s*[^\x00-\x7F]/;
    var RE_TEXT_HEXLINE = /^\s*(?:0x[0-9a-f]{2,}\s+\S+|\S+\s+0x[0-9a-f]{2,}\s*)/i;
    var RE_TEXT_TABLE_ROW = /^\s*\S+\s+\d+\s+(?:static|global|local|\S+)\s*$/;

    // Chinese explanatory text or ASCII-box diagrams that ended up in a code block.
    // C code with Chinese comments is excluded: comments, strings and char literals are
    // stripped first, and a real code block still has enough statement lines afterwards.
    function looksLikeChineseProse(text) {
        var cjk = (text.match(/[\u4e00-\u9fff]/g) || []).length;
        var asc = (text.match(/[A-Za-z]/g) || []).length;
        if (cjk < 12 || cjk < asc * 0.7) {
            return false;
        }
        var code = text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:])\/\/[^\n]*/g, "$1 ").replace(/"(?:\\.|[^"\\\n])*"/g, " ").replace(/'(?:\\.|[^'\\\n])'/g, " ");
        var cjkCode = (code.match(/[\u4e00-\u9fff]/g) || []).length;
        if (cjkCode < 12 || cjkCode < asc * 0.35) {
            return false;
        }
        var lines = text.split("\n").map(function (l) { return l.trim(); }).filter(function (l) { return l !== ""; });
        if (!lines.length) {
            return false;
        }
        var codeLines = 0;
        var cjkLines = 0;
        for (var i = 0; i < lines.length; i++) {
            if (/[;{}]\s*$/.test(lines[i]) || /^#\s*(?:include|define|ifdef|ifndef|endif|pragma|if|else|elif)\b/.test(lines[i])) {
                codeLines++;
            }
            if (/[\u4e00-\u9fff]/.test(lines[i])) {
                cjkLines++;
            }
        }
        if (codeLines > lines.length * 0.25 || cjkLines < lines.length * 0.4) {
            return false;
        }
        // a real code / macro start keeps the block in the scoring layer
        if (/^\s*(?:_Generic\s*\(|__asm_*\b|#\s*(?:include|define)\b)/m.test(text)) {
            return false;
        }
        return true;
    }

    function looksLikeToolText(text) {
        if (looksLikeChineseProse(text)) {
            return true;
        }
        if (RE_ERROR.test(text) || RE_WARNING.test(text) || RE_LD_ERROR.test(text) || RE_NOTE_QUOTE.test(text)) {
            return true;
        }
        if (RE_PKG_ERROR.test(text) && !/[;{}]\s*$/m.test(text)) {
            return true;
        }
        if (RE_OBJDUMP.test(text) || RE_HEXDUMP.test(text) || RE_LOAD_ADDR.test(text)) {
            return true;
        }
        if (RE_SIZE_TABLE.test(text) && !/[{}]/.test(text)) {
            return true;
        }
        if (RE_TEXT_CALLED.test(text)) {
            return true;
        }
        if (RE_TEXT_TABLE_ROW.test(text) && !/[;{}()=]/.test(text)) {
            return true;
        }
        // comment-only lines in assembly style ("; 中文说明\n; 第二行")
        var nonEmptyLines = text.split(/\r?\n/).filter(function (l) { return l.trim() !== ""; });
        if (nonEmptyLines.length >= 1 && nonEmptyLines.every(function (l) { return RE_TEXT_COMMENT_LINE.test(l); })) {
            return true;
        }
        // a line with Chinese prose plus hex offset table ("0x00  sync  (1 字节)")
        if (RE_TEXT_HEXLINE.test(text) && /[\u4e00-\u9fff]/.test(text) && countOf(text, RE_TEXT_HEXLINE) >= 2) {
            return true;
        }
        // "偏移 内容\n0x00 sync ..." without any C punctuation
        if (/[\u4e00-\u9fff]/.test(text) && !/[;{}]|\(\)|==|->|:=/.test(text) && countOf(text, /0x[0-9a-f]{2,}/g) >= 3) {
            return true;
        }
        return false;
    }

    // Further tool output / non-source text. Kept separate from looksLikeToolText
    // because byRules only consults it after the source-code rules had a chance.
    function looksLikeListing(text) {
        var noCodeEnd = !/[;{}]\s*$/m.test(text);
        var lines = text.split(/\r?\n/).map(function (l) { return l.trim(); }).filter(function (l) { return l !== ""; });
        var cjkCount = countOf(text, /[\u4e00-\u9fff]/g);
        // Keil fromelf listing: "000002  4909              LDR      r1,|L2.40|"
        if (countOf(text, /^[0-9a-f]{6}[ \t]+[0-9a-f]{4}[ \t]+/gm) >= 1 && /^[0-9a-f]{6}[ \t]+[0-9a-f]{4}[ \t]+[A-Za-z]/m.test(text)) {
            return true;
        }
        // Keil / ARM map listing: "1 08013588  4675      __user_setup_stackheap:   mov     r5,r14"
        if (countOf(text, /^(?:\d+[ \t]+)?(?:0x)?[0-9a-f]{8}[ \t]+[0-9a-f]{4,8}[ \t]+\S+/gm) >= 2) {
            return true;
        }
        // Keil fromelf -c listing, columns separated by 2+ spaces:
        //   "0x08010188  F000F802  __main:        bl  0x8010190   ; __scatterload_rt2"
        //   "1  0x0801019E  45DA   __scatterload_null:   cmp  r10,r11"
        //   "1 0x080101E0  2300   __scatterload_zeroinit:   movs r3,#0x0"
        //   "2 0x080101E2  2400            movs r4,#0x0"
        // At least one "<addr>  <opcode>" row plus a runtime label / bl target and a real ARM
        // mnemonic; C statements, C++ / C constructs and "{" lines keep the block out.
        if (countOf(text, /^(?:\d+[ \t]+)?(?:0x)?[0-9a-fA-F]{4,8}[ \t]{2,}[0-9a-fA-F]{4,8}[ \t]{2,}/gm) >= 1 && /(?:__[a-z]\w*:|\bbl\s+0x|;\s*__\w+)/.test(text) && /\b(?:bl|ldr|str|mov|movs|push|pop|subs|subne|adds|cmp|bne|bx|adr|ldm\w*|stm\w*|dcd|tst|it|it[et]|orr|bic|lsls|lsrs|asrs|mrs|msr)\b/.test(text) && !/(?:\b(?:int|char|void|return|struct|typedef)\b[^\n]*;[ \t]*$)|(?:^\s*\{)/m.test(text)) {
            return true;
        }
        // ARM / x86 disassembly addresses: "0x0000cd0a <+66>: beq.n ..."
        if (countOf(text, /^\s*(?:0x)?[0-9a-f]{6,8}\s+<[^>\n]*>:/gm) >= 2) {
            return true;
        }
        // GDB / Keil memory dump: "0x20000000 <uxCriticalNesting>:\t0x3020100"
        if (/^\s*0x[0-9a-f]{6,8}\s+<[^>\n]+>:\s+0x[0-9a-f]+/m.test(text)) {
            return true;
        }
        // Valgrind: "==9652== Memcheck, a memory error detector"
        if (/^==\d+==\s+\S/m.test(text)) {
            return true;
        }
        // make / linker / compiler fatal lines without "error:"
        if (/^\s*(?:make|makefile|make\[\d+\]|GNUmakefile|\S+\.mk|ld|arm-none-eabi-ld|ld\.lld|collect2|gcc|g\+\+|cc|arm-none-eabi-gcc|clang)(?::\w+)?:\s*(?:No rule to make target|missing separator|\*{2,}|undefined reference|multiple definition|cannot find|fatal error|unrecognized command|Nothing to be done|Entering directory|warning:|ignoring old commands)/im.test(text) && noCodeEnd) {
            return true;
        }
        // make running a command: "makefile:2: USERNAME = Owner" / "make: debug is up to date." / "make: *** [do] Error 1"
        if (/^\s*(?:make|makefile|make\[\d+\])(?::\d+)?:\s*(?:\w[\w.]* = \S|.*\b(?:is up to date|up to date\.|Stop\.|Error \d+|Leaving directory|Nothing to be done)\b)/m.test(text) && noCodeEnd) {
            return true;
        }
        // shell "No such file or directory" lines from /bin/sh or /bin/bash
        if (/^\s*\/bin\/(?:sh|bash):\s*(?:line \d+: )?\S+: No such file or directory/m.test(text)) {
            return true;
        }
        if (/^\s*(?:bash|sh|zsh|cmd|powershell)(?:\.exe)?:\s*[^\n]*command not found/im.test(text)) {
            return true;
        }
        if (/^\s*(?:Undefined symbols for architecture|duplicate symbol\b|ld: \d+ duplicate symbol)/m.test(text) && noCodeEnd) {
            return true;
        }
        if (/^\s*scons:/im.test(text) && noCodeEnd) {
            return true;
        }
        // "readelf -h x\nELF 头： Magic： 7f 45 4c 46 ..." / "变动节 .rela.dyn"
        if (/^\s*readelf\s+-[a-zA-Z]+\b/m.test(text) && /\b(?:ELF|Magic|Entry point|节头|程序头|动态节)\b/.test(text) && !/[;{}]\s*$/m.test(text)) {
            return true;
        }
        if (/^\s*(?:\S+:\s*)?No such file or directory\s*$/m.test(text) && noCodeEnd) {
            return true;
        }
        // "# GNU Make 3.80\n# Copyright ..." (make -p database header)
        if (/^# GNU Make\b/m.test(text) && noCodeEnd) {
            return true;
        }
        // IAR diagnostics: "Error[Li005]: no definition for ..."
        if (/^\s*(?:Error|Warning|Fatal error|Remark|Info)\[(?:Pe|Pa|Li|Lp|Ta|Be|Co|Ms|Mm|Lo|Lt|Sw|Vl|Ru|Ow|Dm|Ce|Cc|Fo|Cl|Ha|Dr|Mx|Bs|Tr|Vt)\d+\]:/m.test(text)) {
            return true;
        }
        // "***** MPU FAULT *****" banners
        if (/^\s*\*{3,}\s*\S[^*\n]*\*{3,}\s*$/m.test(text) && noCodeEnd) {
            return true;
        }
        if (/^\s*(?:Dump of assembler code for function|Program received signal|Breakpoint \d+ at 0x[0-9a-f]+)/m.test(text)) {
            return true;
        }
        // hex byte strings: "7E FE 27 7D 7D 65"
        if (countOf(text, /(?:^|[\s:])(?:[0-9a-fA-F]{2}[\s]+){4,}[0-9a-fA-F]{2}(?:[\s]|$)/gm) >= 1 && !/0x[0-9a-f]{2,}/i.test(text) && !/[;{}()=<>]/.test(text)) {
            return true;
        }
        // ANSI escape tables: "/033[0m 关闭所有属性" (a lost ESC)
        if (/\/033\[\d+(?:;\d+)*[A-Za-z]/.test(text) && /[\u4e00-\u9fff]/.test(text)) {
            return true;
        }
        // editor settings as JSON fragments, not a full object ("terminal.integrated...": "...")
        if (/^\s*"(?:terminal|cortex-debug|C_Cpp|files|editor|cmake|debug)\.[\w.]+"\s*:\s*"/m.test(text) && !/^\s*\{/m.test(text)) {
            return true;
        }
        // repository links / bare URLs
        if (countOf(text, /^\s*<?https?:\/\/\S+>?\s*$/gm) >= 1 && !/[;{}()]/.test(text)) {
            return true;
        }
        // "\IAR Systems\...\stdio.h" style path listings
        if (/^\s*\\IAR Systems\\\S[^\n]*$/m.test(text) && !/[;{}]/.test(text)) {
            return true;
        }
        if (/^\s*\\\S[^\n]*\\[^\n]*\.(?:h|c|cpp|lib|a)\s*$/m.test(text) && !/[;{}]/.test(text)) {
            return true;
        }
        // directory trees: ├── / └── / "+ Dir:" / "+- File:"
        if (countOf(text, /(?:├──|└──|^\s*\\---|^\s*\|\s+--|^\s*\|\s+\w)/gm) >= 1 && noCodeEnd && !/[;{}()=]/.test(text) && /(?:├|└|\|\s+--|\\---)/.test(text)) {
            return true;
        }
        if (countOf(text, /\b(?:Dir|File|Directory|Folder):\s*\S/g) >= 2 && noCodeEnd) {
            return true;
        }
        // RTOS shell help: "reset     - reset system"
        if (countOf(text, /^\s*[?\w]+(?:\s+-\s+[A-Za-z][^\n]*)$/gm) >= 3 && noCodeEnd) {
            return true;
        }
        // Log-style output: "[TAG] message" lines, "=== Banner ===", "--- step ---"
        if (countOf(text, /^\s*\[(?:[A-Z][A-Z0-9_]{1,15}|[A-Za-z_][A-Za-z0-9_]{1,24})\] /gm) >= 2 && noCodeEnd && !/^\s*(?:function|def|class)\b/m.test(text) && !/^\s*#\s*(?:include|define)/m.test(text)) {
            return true;
        }
        if (countOf(text, /^\s*(?:===+|---+)\s+[^\n]+?\s+(?:===+|---+)\s*$/gm) >= 2 && noCodeEnd && !/^\s*(?:#include|#define|typedef|struct|enum|int\s+main)/m.test(text)) {
            return true;
        }
        // demo / runtime output: several lines that read like "X created", "X closed", "X saved" ...
        // ("LogManager instance created. File: app.log", "Observer 'disk_driver' registered to device 'sda'")
        if (countOf(text, /^[ \t]*(?!\d+\.\s)(?:[\w'()\-.:=/\[\],]+[ \t]+){0,5}(?:[Cc]reated|[Dd]estroyed|[Cc]losed|[Ii]nitialized|[Cc]ompleted|[Ss]tarted|[Ss]topped|[Ff]inished|[Pp]assed|[Ff]ailed|[Ss]aved|[Uu]pdated|[Ll]oaded|[Aa]ttached|[Rr]egistered|[Cc]hanged|[Oo]pened|ready|[Ee]nded|[Ee]xited|[Ss]ent|[Rr]eceived|[Ww]ritten|[Pp]arsed|[Ff]iltered|[Ss]orted|[Rr]emoved|[Aa]dded|[Mm]oved|[Pp]ressed|[Uu]ndone|[Ee]xecuted|[Tt]raversing|[Nn]otifying|[Ee]mitting|[Dd]elegating|[Rr]eturned|[Ff]ound|[Mm]atching|[Cc]hecking|[Pp]rocessing|[Pp]rocessed|[Aa]llocated|[Ff]reed|[Ee]nabled|[Dd]isabled|[Ss]ubscribed|[Jj]oined|[Tt]oggled|[Rr]estored|[Cc]ancelled|[Cc]anceled|[Qq]ueued|[Dd]rawn|[Dd]rew|[Rr]endered|[Pp]lugged|[Dd]eleted|[Dd]isplayed|[Ss]ubmitted|[Tt]riggering|[Hh]andling|[Uu]pdating|[Rr]estoring|[Tt]urning|[Tt]urned|[Dd]enied|destroye|[Rr]esolved|[Cc]onnected|[Ee]stablished|[Dd]isconnected|[Ll]ooked|set|[Dd]rawing|[Mm]aintaining|[Ss]witching|[Ll]ogged|[Ll]ogging|[Ii]nvoked|[Ee]mitted|[Dd]elegated|[Nn]otified|[Ll]ocked|[Uu]nlocked|[Ww]aiting|[Bb]locked|[Rr]eleased|[Aa]cquired|[Ss]ignaled|[Bb]roadcast|[Pp]ublished|[Dd]elivered|[Cc]onsumed|[Pp]roduced|[Aa]nnotated|[Cc]ached|[Ff]lushed|[Cc]ommitted|[Rr]olled|[Rr]ejected|[Aa]ccepted|[Dd]ecoded|[Ee]ncoded|[Cc]ompressed|[Dd]ecompressed|[Ee]ncrypted|[Dd]ecrypted|[Pp]ositioned|[Ff]acing|[Ii]nitializing|[Rr]egistering|[Ss]tarting|[Bb]uilt|[Cc]onverting|[Rr]ead|[Ww]riting|[Dd]eleting|[Dd]rew|[Dd]rawing)\b[^\n;{}]*$/gm) >= 2 && noCodeEnd && !/^\s*#\s*(?:include|define)/m.test(text) && !/\b(?:int|void|char|return)\b/.test(text) && !/[({]\s*$|^\s*(?:if|for|while|switch|else)\b/m.test(text) && !countOf(text, /[\u4e00-\u9fff]/g) && !/[;{}]\s*$/m.test(text)) {
            return true;
        }
        // runtime log with "=== Banner ===" / "--- Banner ---" lines and plain status lines
        // ("Built basic chassis", "Added int param: port=8080", "Process 1 executing...")
        var bannerCount = countOf(text, /^\s*(?:===+|---+|=====)\s+[^\n]+\s+(?:===+|---+|=+)\s*$/gm);
        if (bannerCount >= 2 && noCodeEnd && !/[;{}]/.test(text) && !/^\s*(?:#include|#define|typedef|struct|enum|def |class |function)\b/m.test(text) && !/^(?:\s|\t)*\S+\s*\([^)]*\)\s*\{|=>/.test(text)) {
            return true;
        }
        if (countOf(text, /^\s*(?:Thread\s+#?\d+|Process\s+\d+|PID\s+\d+)\b/gim) >= 2 && noCodeEnd && !/[;{}]/.test(text)) {
            return true;
        }
        // arithmetic printout: "1 + 2 * 3 = 7" / "Result of 3 + 4 * 2 = 11"
        if (/^\s*(?:Result of\s+)?[\d\s+\-*/().]+=\s*-?\d+(?:\.\d+)?\s*$/m.test(text) && noCodeEnd && !/[;{}]/.test(text)) {
            return true;
        }
        // test-runner summaries: "Running build/sum/sum_tests" + "OK (1 tests, 1 ran, 1 checks, 0 ignored, 0 filtered out, 0 ms)"
        if (/^OK \(\d+ tests?, \d+ ran/m.test(text) || /^Errors \(\d+ failures?, \d+ tests?, \d+ ran/m.test(text) || /^\s*Running\s+\S+\s*$/m.test(text) && /^\s*\.\s*$/m.test(text) && /^OK \(|^Errors \(/m.test(text)) {
            return true;
        }
        // make -d trace: "File all does not exist.", "Must remake target app/player/play_mp3.o.", "Got a SIGCHLD; 1 unreaped children."
        if (/^\s*(?:File\s+\S+\s+does not exist\.|Must remake target\s+\S+|Got a SIGCHLD;|Putting child\s+0x[0-9a-f]+|Successfully remade target file)/m.test(text) && noCodeEnd) {
            return true;
        }
        // cProfile / pstats table: "  8000    0.266    0.000    0.292    0.000 {built-in method io.open}"
        if (countOf(text, /^\s*\d+\s+\d+\.\d+\s+\d+\.\d+\s+\d+\.\d+\s+\d+\.\d+\s+(?:\{[^}\n]+\}|\S+\.py:\d+\([^)\n]+\)|\S+:\d+\([^)\n]+\))/gm) >= 2 && /^\s*ncalls\s+tottime\s+percall\s+cumtime/m.test(text)) {
            return true;
        }
        // RTOS thread unwind dump: "Unwind Frame(0): CFA:00000040007ffe10, SP:..., RA:..."
        if (/^\s*Unwind Frame\(\d+\):\s*CFA:/m.test(text) && /\bR\d\d:[0-9a-f]{8,}/.test(text)) {
            return true;
        }
        // Kconfig / menuconfig rows: "[*] nr_micro_shell:... --->"  /  "tools packages --->"
        if (/^\s*\[\s*[* ]\s*\]\s+[\w-]+:.*$/m.test(text) && /--->\s*$/m.test(text)) {
            return true;
        }
        // a lone "[LOG] ..." / "[TIMER] ..." log line (not preceded by code on the same line)
        if (/^\s*\[[A-Z][A-Z0-9_]{1,15}\]\s+[A-Za-z][^\n;{}]*$/m.test(text) && !/[;{}]\s*$/m.test(text) && !/^\s*(?:#\s*(?:include|define)|static|const|struct|typedef|int|void)\b/m.test(text)) {
            return true;
        }
        // Chinese flow diagram with arrows: "ISR → 消息队列 → 分发任务 → notify()"
        if (/[\u4e00-\u9fff]/.test(text) && /(?:→|↓|←|↑)/.test(text) && !/[;{}]/.test(text) && !/^\s*(?:_Generic|__asm|#\s*(?:include|define))/m.test(text) && (text.match(/[\u4e00-\u9fff]/g) || []).length >= 3) {
            return true;
        }
        // glibc backtrace: "backtrace: ./backtrace_demo(func_c+0x16) [0x40069a]"
        if (/^\s*backtrace:/m.test(text) && /\(\w+\+0x[0-9a-f]+\)\s*\[0x[0-9a-f]+\]/.test(text)) {
            return true;
        }
        // build progress lines: "Compiling main.c to main.o", "Linking build/x.elf", "Generating ..."
        if (/^\s*(?:Compiling|Linking|Generating|Archiving|Building|Creating)\s+\S+\.(?:c|cpp|cc|o|obj|elf|axf|bin|hex|lib|a)(?:\s+\S+){0,2}\s*$/m.test(text) && noCodeEnd && !/[;{}]/.test(text)) {
            return true;
        }
        // file lists printed by make: "MOD_SRC_ALL_FILES: src/dictionary.c src/iniparser.c" / "All files: ... Exclude files: ..."
        if (/^\s*[A-Za-z_][\w ]*:\s+(?:\S+\.(?:c|cpp|cc|h|hpp|o|mk|s|S)\s*)+$/m.test(text) && noCodeEnd && !/[;{}]/.test(text)) {
            return true;
        }
        if (/^(?:All files|Exclude files|Filtered files|Source files|Object files):/m.test(text) && noCodeEnd) {
            return true;
        }
        // bare source-file list: "src/test1.c src/test3.c src/test4.c"
        if (/^[ \t]*(?:\S+\.(?:c|cpp|h|o|s)\s+){2,}\S+\.(?:c|cpp|h|o|s)\s*$/m.test(text) && !/[;{}]/.test(text)) {
            return true;
        }
        // "key: value" runtime state dumps with several lines and no code punctuation
        if (countOf(text, /^\s*[A-Za-z][\w .'-]*:\s+\S[^\n]*$/gm) >= 4 && noCodeEnd && !/[;{}()=<>\[\]#]/.test(text)) {
            return true;
        }
        // demo output with an inline JSON payload: 'Processed JSON: {"rows": [...]}'
        if (lines.length >= 2 && !/;\s*$/m.test(text) && !/^\s*===/m.test(text)) {
            for (var lj = 0; lj < lines.length; lj++) {
                var ljm = /^[A-Za-z][\w -]*:\s*(\{[\s\S]*\})$/.exec(lines[lj]);
                if (ljm) {
                    try {
                        JSON.parse(ljm[1]);
                        return true;
                    } catch (e) { /* not JSON */ }
                }
            }
        }
        // demo output: a "Parsed config:" heading followed by simple assignments
        if (lines.length >= 2 && /^[A-Z][a-z]+(?: [a-z]+)*:\s*$/.test(lines[0]) && lines.slice(1).every(function (l) { return /^[a-z_]\w*\s*=\s*(?:-?\d+(?:\.\d+)?|true|false|"[^"]*"|'[^']*'|[A-Za-z_]\w*)\s*$/.test(l); }) && !/[;{}()\[\]]/.test(text)) {
            return true;
        }
        // regex demo results: "'aab' → match"
        if (lines.filter(function (l) { return /^'[^'\n]*'\s*→\s*(?:match|no match)\s*$/.test(l); }).length >= 2) {
            return true;
        }
        // boolean algebra printout: "(A AND B) OR NOT C = false"
        if (lines.length >= 1 && lines.every(function (l) { return /^[\w\s()]+(?:\bAND\b|\bOR\b|\bNOT\b)[\w\s()]*=\s*(?:true|false)\s*$/i.test(l); })) {
            return true;
        }
        // numeric status output: "temp:25\nhum:50", "=== First measurement ===\ntemp:25..."
        var kvNum = /^[A-Za-z][\w .'()\-]*:\s*-?\d+(?:[ ,.;:+-]+\d+)*\s*$/;
        var kvBanner = /^(?:===+|---+|=+)\s+[^\n]+?\s*(?:===+|---+|=+)\s*$/;
        if (lines.length >= 2 && lines.filter(function (l) { return kvNum.test(l); }).length >= 2 && lines.every(function (l) { return kvNum.test(l) || kvBanner.test(l); }) && !/[;{}]/.test(text) && cjkCount === 0) {
            return true;
        }
        // bare callback name list: "event1_cb\nevent2_cb\nevent3_cb"
        if (lines.length >= 3 && lines.every(function (l) { return /^[a-z_][a-z0-9_]*$/.test(l) && /_cb$/.test(l); })) {
            return true;
        }
        // empty markdown fence pasted as content: "```\n```"
        if (lines.every(function (l) { return /^`{3,}$/.test(l); })) {
            return true;
        }
        // timing printout: "test on stack 0.191008\ntest on heap 20.0215"
        if (lines.length >= 2 && lines.every(function (l) { return /^[A-Za-z][\w ():.-]*\d+(?:\.\d+)?$/.test(l); }) && lines.some(function (l) { return /\d+\.\d+/.test(l); }) && !/[;{}]/.test(text)) {
            return true;
        }
        // malloc log: "malloc success,p = 0x7fc6fb5ac010"
        if (lines.some(function (l) { return /^malloc success\b/.test(l); }) && !/[;{}]/.test(text)) {
            return true;
        }
        // C++ destructor / reference-count debug print: "in Test", "in ~Test", "in Base::~Base", "controller use_count: 2"
        var dtorLine = /^(?:in\s+(?:(?:[A-Za-z_]\w*::)*~?[A-Za-z_]\w*)|(?:int\s+)?(?:[A-Za-z_]\w*::)*~?[A-Za-z_]\w*::~[A-Za-z_]\w*|[A-Za-z_]\w*(?:\s+[A-Za-z_]\w*)*\s+use_count:\s*\d+)$/;
        if (lines.length >= 1 && lines.every(function (l) { return dtorLine.test(l); }) && /(?:~|use_count)/.test(text) && !/[;{}]/.test(text)) {
            return true;
        }
        // lone absolute path: "/etc/security/limits.conf"
        if (lines.length === 1 && /^\/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+$/.test(lines[0])) {
            return true;
        }
        // compiler option table with Chinese notes: "--diag_warning=error   将warning视为error"
        if (lines.filter(function (l) { return /^--[a-z_]+(?:=\S+)?\s+[\u4e00-\u9fff]/.test(l); }).length >= 2) {
            return true;
        }
        // numbered Chinese documentation with "//" comments ("1. vpath <pattern> ... //为符合...")
        if (/^\d+\.\s+\S/m.test(text) && /\/\/[^\n]*[\u4e00-\u9fff]/.test(text) && cjkCount >= 12 && !/[;{}]\s*$/m.test(text)) {
            return true;
        }
        // Chinese bullet list: "* lenght/Extended lenght: ..."
        if (lines.length >= 2 && lines.every(function (l) { return /^\*\s+\S/.test(l); }) && cjkCount >= 12 && !/[;{}]/.test(text)) {
            return true;
        }
        // Chinese heading line followed by English term definitions
        if (lines.length >= 3 && lines.length <= 8 && cjkCount >= 12 && /^[\u4e00-\u9fff][^，。；]*，/.test(lines[0]) && lines.slice(1).every(function (l) { return /[A-Za-z]{3,}/.test(l) && /[\u4e00-\u9fff]/.test(l); }) && !/[;{}=]|->/.test(text)) {
            return true;
        }
        // math notes in Chinese comments: "// 当 n 是 2 的幂 ...\na % n = a & (n - 1)"
        var mathIsComment = function (x) { return /^\/\/[^\n]*$/.test(x); };
        var mathIsExpr = function (x) {
            var c = x.replace(/\/\/[^\n]*$/, "");
            return /^[\w\s%&|^~+\-*\/()<>=.]+$/.test(c) && /[=<>%&|^~+\-*\/]/.test(c);
        };
        if (lines.length >= 2 && lines.every(function (l) { return mathIsComment(l) || mathIsExpr(l); }) && lines.some(function (l) { return !mathIsComment(l); }) && cjkCount >= 8 && lines.some(function (l) { return /\/\/[^\n]*[\u4e00-\u9fff]/.test(l); }) && !/[;{}]/.test(text)) {
            return true;
        }
        // call-graph / layering diagram with arrows and Chinese notes:
        //   "app -> drv_pedometer_a\n//调用关系全部替换为\napp -> drv_pedometer_b"
        if (/[\u4e00-\u9fff]/.test(text) && !/[;{}]/.test(text) && lines.filter(function (l) { return /^[A-Za-z_]\w*\s*->\s*[A-Za-z_]\w*\s*$/.test(l); }).length >= 2) {
            return true;
        }
        // box-drawing diagrams, directory trees and terminal boxes: "┌──...│ 业务逻辑层 │...└──"
        if (lines.filter(function (l) { return /[│┌┐└┘]/.test(l); }).length >= 2 && !/^\s*@?echo\b/m.test(text) && noCodeEnd) {
            return true;
        }
        // Chinese-only notes ("命令 [参数1] [参数2] ...")
        if (cjkCount >= 4 && !/[A-Za-z]/.test(text) && !/[;{}]/.test(text)) {
            return true;
        }
        // placeholder names with Chinese slots: "u8g2_font_[名称]_[变体]"
        if (lines.every(function (l) { return /^[A-Za-z0-9_\-]+(?:\[[\u4e00-\u9fff][^\]\n]*\][A-Za-z0-9_\-]*)+$/.test(l); })) {
            return true;
        }
        // dot-separated placeholder hierarchy: "<group of groups>. <group of processors>.<processor>.<core>"
        if (lines.length >= 2 && lines.every(function (l) { return /^(?:<[^<>\n]+>\s*\.\s*)+<[^<>\n]+>$/.test(l); })) {
            return true;
        }
        // field layout notes with full-width parentheses: "bmRequestType(1)+bRequest（1）+wvalue（2）..."
        if (/（\d+）/.test(text) && !/[;{}]/.test(text) && lines.length <= 2) {
            return true;
        }
        // pseudo-code with C-style trailing comments and Chinese explanation:
        //   "CFA0 = sp + offset0;  //最后一级..."
        var pseudoAssign = /^[A-Za-z_]\w*\s*=\s*[A-Za-z_]\w*(?:\s*[+\-*\/]\s*[A-Za-z_0-9]\w*)*\s*;\s*(?:\/\/[^\n]*)?$/;
        if (lines.length >= 2 && lines.every(function (l) { return /^\/\/[^\n]*$/.test(l) || pseudoAssign.test(l) || /^\.{3,}$/.test(l); }) && lines.some(function (l) { return pseudoAssign.test(l); }) && lines.some(function (l) { return /\/\/[^\n]*[\u4e00-\u9fff]/.test(l); }) && cjkCount >= 12 && !/[{}]/.test(text)) {
            return true;
        }
        // hex byte | table: "0x03|0x08|0x0b|'t'|'e'|'s'|'t'|..."
        if (countOf(text, /0x[0-9a-fA-F]{2}\s*\|/g) >= 3 && noCodeEnd) {
            return true;
        }
        // Chinese-only "//" comment notes: "// GDB调试时的输出差异\n// p names -> ..."
        if (lines.length >= 3 && lines.every(function (l) { return /^\/\/[^\n]*$/.test(l); }) && cjkCount >= 12 && !/[;{}]/.test(text)) {
            return true;
        }
        // function documentation with a "说明:" block after the signature
        if (/^\s*说明\s*[:：]\s*$/m.test(text) && /^\s*\d+\.\s+/m.test(text) && !RE_CMAKE_STRONG.test(text)) {
            return true;
        }
        return false;
    }

    function isAsm(text, lines) {
        // C source with an inline-asm snippet or a compiler listing attached is C, not asm
        if (/#\s*include\b|\b(?:int|void)\s+\w+\s*\([^)]*\)\s*\{/.test(text)) {
            return "";
        }
        var nonEmpty = lines.filter(function (l) { return l.trim() !== "" && !/^\s*[;@]/.test(l) && !/^\s*\/\*.*\*\/\s*$/.test(l) && !/^\s*(?:\/\/|#)\s/.test(l); });
        if (!nonEmpty.length) {
            return "";
        }
        var armHits = 0;
        var x86Hits = 0;
        var arm64Hits = 0;
        var attHits = 0;
        var attTotal = 0;
        var attImplicit = 0;
        var asmWords = 0;
        for (var i = 0; i < nonEmpty.length; i++) {
            var l0 = nonEmpty[i].replace(/\s*;.*$/, "").replace(/\s+(?:#|\/\/|\/\*).*$/, "").replace(/\s*\/\*.*\*\/\s*$/, "");
            // strip a leading label ("Reset_Handler:", "addr1:") before matching
            var l = l0.replace(/^\s*[A-Za-z_.$][\w.$]*:\s*/, "");
            if (RE_ARM_INSN.test(l) && RE_ARM_COND.test(l)) {
                armHits++;
            } else if (RE_ARM_BRACKET.test(l) || RE_ARM_DIRECTIVE.test(l) || RE_ARM_TYPO.test(l0)) {
                armHits++;
            }
            if (RE_X86_INSN.test(l) && /(?:^|[^%\w])(?:e[a-d]x|e[sd]i|e[bs]p|\b(?:dword|word|byte|qword)\s+ptr|eax|ebx|ecx|edx|rax|rdi|rsi|rsp)(?:\b|\s)|\[[a-z]+\s*[+-]/i.test(l)) {
                x86Hits++;
            }
            // AArch64: an instruction mnemonic plus an x/w/sp/vector register or [sp, ...];
            // "B b2 = 1" style C++ declarations are not instructions ("= value").
            if (RE_ARM64_INSN.test(l) && !/=\s+\S/.test(l) && (RE_ARM64_REGS.test(l) || RE_ARM64_MEM.test(l) || /^\s*(?:ret|nop|wfi|wfe|sev|yield)\s*$/i.test(l))) {
                arm64Hits++;
            }
            // AT&T x86: mnemonic with %reg operands, $imm or -0x..(%rbp)
            if (RE_AT_T_INSN.test(l) || RE_AT_T_HINT.test(l)) {
                attHits++;
                attTotal++;
                asmWords++;
            } else if (RE_AT_T_IMPLICIT.test(l)) {
                attImplicit++;
                attTotal++;
            }
        }
        // a section/global/label prologue alone is not evidence enough
        if (/^\s*(?:section|\.text|\.data)\b/mi.test(text) && x86Hits < 2) {
            x86Hits = 0;
        }
        var directives = countOf(text, /^\s*\.(?:weak|set|word|thumb_func|syntax|section|align|global|globl|type|size|text|data|equ)\b/gim);
        if (nonEmpty.length >= 2 && nonEmpty.length <= 3 && armHits === nonEmpty.length) {
            return "armasm";
        }
        if (nonEmpty.length >= 2 && nonEmpty.every(function (l) { return /^\s*nop\s*$/i.test(l); })) {
            return "armasm";
        }
        if (armHits >= 2 && armHits >= x86Hits) {
            return "armasm";
        }
        if (x86Hits >= 2) {
            return "x86asm";
        }
        if (arm64Hits >= 2 && arm64Hits >= armHits) {
            return "armasm";
        }
        // AT&T syntax: two or more operand-bearing instructions, or an
        // instruction pair joined by implicit leave/ret
        if (attHits >= 2 && attHits >= armHits && x86Hits === 0) {
            return "x86asm";
        }
        if (attHits >= 1 && attImplicit >= 1 && !/[;{}]\s*$/m.test(text)) {
            return "x86asm";
        }
        // a single AT&T instruction with an explicit operand: "mov $0x0,%eax", "sub $0x40,%rsp",
        // "mov %eax,-0x4(%rbp)", "callq 46 <main+0x2c>" — only when it is the whole block
        if ((attHits >= 1 || /^\s*(?:mov|movl|movq|movz\w*|xor\w*|add\w*|sub\w*|cmp\w*|lea\w*|callq?|push\w*|pop\w*)\s+(?:\$?[-0-9a-fx]+\s*,\s*)?(?:%[a-z0-9]+|[0-9a-f]+\s+<[^>\n]+>)/i.test(trim(text))) && nonEmpty.length === 1 && !/[;{}]\s*$/m.test(text) && !/\b(?:int|void|char|struct|typedef|return|printf)\b/.test(text)) {
            return "x86asm";
        }
        if (directives >= 1 && /\b(?:NMI_Handler|Reset_Handler|Default_Handler|__stack_top__|__init_array_start)\b/.test(text) && !/[;{}]/.test(text.replace(/;.*$/gm, ""))) {
            return "armasm";
        }
        if (directives >= 1 && /^\s*Reset_Handler\s*:/m.test(text) === false && /^\s*\.set\s+\w+\s*,\s*\w+/m.test(text)) {
            return "armasm";
        }
        // label + ARM instructions, or a single ldr/msr line inside comments
        if (/^\s*[A-Za-z_]\w*:\s*$/m.test(text) && armHits >= 2) {
            return "armasm";
        }
        if (armHits >= 1 && nonEmpty.length === 1 && /^\s*ldr\s+\w+\s*,\s*=/.test(nonEmpty[0])) {
            return "armasm";
        }
        // a single AArch64 instruction or a labelled AArch64 block
        var codeLines = nonEmpty.filter(function (x) { return !/^\s*\./.test(x); });
        if (arm64Hits >= 1 && codeLines.length <= 12 && arm64Hits * 2 >= codeLines.length && !/[;{}]\s*$/m.test(text) && !/\b(?:int|struct|typedef|return)\b/.test(text)) {
            return "armasm";
        }
        // "Reset_Handler:\n ldr sp, =stack_top\n bl my_entry"
        if (/^\s*[A-Za-z_.]\w*:\s*$/m.test(text) && armHits >= 1 && /\b(?:ldr|adr)\s+\w+\s*,\s*=\w+/.test(text)) {
            return "armasm";
        }
        // a lone "ret" / "leave" is too weak; skip (needs attImplicit branch above)
        return "";
    }

    function isLinkerScript(text) {
        if (RE_LD_SECTIONS.test(text) || RE_LD_MEMORY.test(text)) {
            return true;
        }
        if (/\b(?:typedef|#include|#define|switch\s*\()\b/.test(text)) {
            return false;
        }
        var bare = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
        var strong = countOf(bare, /^\s*(?:PROVIDE(?:_HIDDEN)?|KEEP|ALIGN)\s*\(/gm);
        strong += countOf(bare, /\b(?:SIZEOF|ADDR|ORIGIN|LENGTH|ABSOLUTE|DEFINED)\s*\([^)\n]*\)/g);
        // "PROVIDE(__app_entry__ = 0x08020000);" is a linker-script assignment on its own
        if (/^\s*PROVIDE(?:_HIDDEN)?\s*\(\s*\w+\s*=\s*(?:0x[0-9a-f]+|\d+)\s*\)\s*;?\s*$/m.test(bare)) {
            strong += 2;
        }
        if (/^\s*ASSERT\s*\([\s\S]*\)\s*(?:;\s*)?(?:\/\*[\s\S]*?\*\/)?\s*$/m.test(text) && !/[{}]/.test(text)) {
            strong += 2;
        }
        if (RE_LD_MEMLINE.test(text)) {
            strong += 2;
        }
        if (RE_LD_SECTION_LINE.test(text)) {
            strong += 1;
        }
        if (RE_LD_ASSIGN_DOT.test(text)) {
            strong += 1;
        }
        if (strong >= 2 && !/\b(?:return|typedef)\b/.test(text) && !/^\s*(?:int|void|static|struct|enum)\b[\s\S]*;\s*$/m.test(text)) {
            return true;
        }
        return false;
    }

    function isShell(text) {
        if (/^\s*@echo\s+off\b/im.test(text) || (/^\s*setlocal\b/im.test(text) && /%[A-Za-z_]\w*%/.test(text))) {
            return false;
        }
        var lines = text.split(/\r?\n/);
        var nonComment = lines.filter(function (l) {
            var t = l.trim();
            return t !== "" && t.charAt(0) !== "#";
        });
        if (!nonComment.length) {
            return false;
        }
        // assignment-only snippets without shell syntax are ambiguous
        var assignments = 0;
        var commands = 0;
        for (var i = 0; i < nonComment.length; i++) {
            var l = nonComment[i];
            if (/^\s*(?:export\s+)?[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|[^\s"'`]*)\s*$/.test(l)) {
                assignments++;
            }
            if (/^\s*(?:export\s+)?[A-Za-z_][A-Za-z0-9_]*=\$\(/.test(l) || /^\s*(?:export\s+)?[A-Za-z_][A-Za-z0-9_]*="[^"]*\$[({]/.test(l)) {
                commands++;
            }
        }
        // prompt lines ("user@host:~$ cmd", "(gdb) cmd") and the commands typed after them
        var promptLines = 0;
        var promptCmds = 0;
        for (var p = 0; p < nonComment.length; p++) {
            var pl = nonComment[p].trim();
            if (/^\(gdb\)\s*\S/.test(pl)) {
                promptLines++;
                promptCmds++;
            } else if (/^[\w.-]+@[\w.-]+(?::[^\s$#]*)?\s?[$#]\s*\S/.test(pl)) {
                promptLines++;
                if (!/^[\w.-]+@[\w.-]+(?::[^\s$#]*)?\s?[$#]\s*$/.test(pl)) {
                    promptCmds++;
                }
            }
        }
        // a "$ cmd" transcript is a shell session when several commands are typed,
        // or when a single "$ make/gcc/ld/..." line is followed by build output
        // ("$ make ...\nmake: *** ..."); a lone "$ ls -la" + directory listing stays tool text
        var dollarPrompts = 0;
        var dollarBuild = 0;
        for (var q = 0; q < nonComment.length; q++) {
            var dl = nonComment[q].trim();
            if (/^\$\s+\S/.test(dl)) {
                dollarPrompts++;
                if (/^\$\s+(?:[A-Za-z_]\w*=\S*\s+)*(?:make|gcc|g\+\+|cc|clang|ld|cmake|ninja|arm-none-eabi-\S+|qemu-\S+|openocd|st-flash|(?:sh|bash)\b|\.\/)\S*/.test(dl)) {
                    dollarBuild++;
                }
            }
        }
        if (dollarPrompts >= 2 || dollarBuild >= 1 || ((promptCmds >= 1 || promptLines >= 2) && (promptCmds >= 2 || !/\b(?:int|void|char|static|struct|return|printf)\b/.test(text)))) {
            return true;
        }
        // gdb command scripts: "set remote hardware-breakpoint-limit 6" / "target remote localhost:3333" / "pi current_arch.xxx = ..."
        if (countOf(text, /^\s*(?:set\s+[a-z][\w-]+\s+\S|target\s+(?:remote|extended-remote)\s+\S|pi\s+[a-z_]\w*\.\w+|continue\b|monitor\s+\w+)/gm) >= 2 && !/[;{}]\s*$/m.test(text)) {
            return true;
        }
        if (/^\s*target\s+remote\s+\S+\s*$/.test(text) && nonComment.length === 1) {
            return true;
        }
        var cmdLines = 0;
        for (var j = 0; j < nonComment.length; j++) {
            // "<placeholder>" arguments are normalised so the command word is still seen
            var t = nonComment[j].trim().replace(/<[^<>\s]+>/g, "X");
            if (RE_SHELL_LINE_CMD.test(t) && !/[;{}]\s*$/m.test(t)) {
                cmdLines++;
            }
        }
        var shellOps = countOf(text, /\|\s*(?:cut|grep|sed|awk|tee|sort|uniq|xargs|head|tail|tr|xxd|wc)\b|\$\([^)]+\)|\$\{[^}]+\}|\b(?:then|fi|done|esac)\b|&&|\|\|/g);
        var pipeRedirect = /\|\s*\S|>\s*[\w./-]+|>>\s*[\w./-]+/.test(text);
        var foreignSyntax = /[;{}]\s*$/m.test(text) && /\b(?:int|void|typedef|struct|return)\b/.test(text);
        if (foreignSyntax) {
            return false;
        }
        if (/^\s*#\s*(?:include|define|ifdef|ifndef|pragma)\b/m.test(text)) {
            return false;
        }
        // well-known single commands: "<tool> <args>" or "<tool> arg1 && arg2"
        var firstLine = nonComment[0].trim();
        if (/^\$\s+\S/.test(firstLine) || /^npm (?:ERR!|error\b|warn\b)/.test(firstLine) || /^yarn (?:error\b|warning\b)/.test(firstLine) || /^pnpm ERR_/.test(firstLine)) {
            return false;
        }
        if (/^(?:sudo\s+)?(?:apt(?:-get)?|yum|dnf|brew|gem|pip3?|npm|yarn|pnpm|go\s+(?:install|build|run|get)|ruby|gcc|g\+\+|cc|clang|arm-none-eabi-\w+|aarch64-[\w-]+|arm-[\w-]+|openocd|st-flash|xcode-select|ninja|make|cmake|ceedling|git\s+(?:clone|pull|push|fetch|checkout|commit|status|log|diff)|mkdir|cd|ls|cp|mv|rm|chmod|touch|tar|gzip|zip|unzip|curl|wget|python3?|pip3?|JLinkGDBServer|srec_cat(?:\.exe)?|imgtool\.py|trice)\s+\S/.test(firstLine) && nonComment.length === 1 && !/[;{}]\s*$/.test(firstLine) && !/^\S+ (?:ERR!|error|warn)\b/i.test(firstLine)) {
            return true;
        }
        // a one-line command introduced by a short build banner ("Building target\ngcc -o target target.c")
        if (cmdLines >= 1 && nonComment.length === 2 && /^[A-Z][\w ]{3,40}$/.test(firstLine)) {
            return true;
        }
        if (commands >= 1 && (pipeRedirect || shellOps >= 1 || cmdLines >= 1)) {
            return true;
        }
        if (nonComment.length <= 2 && /^\s*(?:arm-none-eabi-|xtensa-[\w-]+-elf-|riscv\d*-[\w-]+-elf-|aarch64-[\w-]+-|arm-[\w-]+-|gcc|g\+\+|cc|clang|ruby|openocd|st-flash|JLinkGDBServer|srec_cat\.exe|cp|xcopy|copy)\s/.test(text.replace(/<[^<>\s]+>/g, "X"))) {
            return true;
        }
        if (cmdLines >= 2) {
            return true;
        }
        // a short transcript of two or three command lines
        if (cmdLines >= 1 && nonComment.length >= 2 && nonComment.length <= 3 && !/[;{}]\s*$/m.test(text)) {
            return true;
        }
        // one command line with a pipeline ("env | grep VAR", "ps aux | grep X")
        if (cmdLines >= 1 && nonComment.length === 1 && pipeRedirect) {
            return true;
        }
        if (cmdLines >= 1 && assignments >= 1) {
            return true;
        }
        if (cmdLines >= 1 && /^\s*#/.test(lines[0]) && !/[;{}]/.test(text)) {
            return true;
        }
        if (assignments >= 2 && /\$\{?[A-Za-z_]/.test(text)) {
            return true;
        }
        if (cmdLines >= 1 && /\$\(|\$\{|\$\d/.test(text)) {
            return true;
        }
        // multi-line command with backslash continuations:
        //   "cpptesttrace \\\n--cpptesttraceProjectName=project \\\n./build.sh"
        if (nonComment.length >= 2) {
            var cont = nonComment.map(function (l) { return l.trim(); });
            if (/^[A-Za-z_][\w.-]*\s*\\$/.test(cont[0])) {
                var contRest = cont.slice(1);
                if (contRest.every(function (x) { return x === "\\" || /^-/.test(x) || /^[A-Za-z_][\w.-]*\s*=/.test(x) || /^\S+\s*\\?$/.test(x); }) && contRest.filter(function (x) { return /^-{1,2}[A-Za-z]/.test(x); }).length >= 1) {
                    return true;
                }
            }
        }
        // a single command given by absolute path: "/sbin/sysctl -p"
        if (nonComment.length === 1 && /^(?:sudo\s+)?\/(?:usr\/)?(?:s?bin|lib|lib64|opt)\/[\w.\/-]+\s+\S/.test(firstLine) && !/[;{}]\s*$/.test(firstLine)) {
            return true;
        }
        // radare2 one-liner: "r2 -n -a arm -b 16 -m 0x08000000 startup.bin"
        if (nonComment.length === 1 && /^(?:sudo\s+)?(?:r2|radare2)\s+-/.test(firstLine)) {
            return true;
        }
        // shell test expression: "test -a 1"
        if (nonComment.length === 1 && /^test\s+-[a-z]+\s+\S/.test(firstLine)) {
            return true;
        }
        // a single well-known one-line command without flags-specific path noise
        if (nonComment.length === 1 && /^\s*(?:sudo\s+)?(?:apt(?:-get)?\s+(?:install|update|upgrade|remove|purge)|yum\s+install|pip3?\s+install|npm\s+(?:install|run|i)\b|gem\s+install|go\s+install|make(?:\s+[\w.=-]+)*|ninja(?:\s+-j\d+)?|cmake\s+(?:-G\s+"[^"]+"|--build\s+\S|--version|-D\S+\s+\S+|\.\.)\S*|xcode-select\s+--install|lsof\s+-p\s+\S+|st-flash\s+\S+|openocd\s+[–-]\w+|nproc|ulimit\s+-s(?:\s+\d+)?|gdb(?:\s+\S+)?|(?:sudo\s+)?(?:sh|bash)\s+\S+\.sh|(?:\.\/|\.\\)[\w.\/-]+)\s*$/.test(text)) {
            return true;
        }
        return false;
    }

    function isYaml(text) {
        var lines = text.split(/\r?\n/);
        if (lines.length < 2 || lines.length > MAX_YAML_LINES) {
            return false;
        }
        var keys = 0;
        var seq = 0;
        var other = 0;
        for (var i = 0; i < lines.length; i++) {
            var l = lines[i];
            var t = l.trim();
            if (t === "" || t.charAt(0) === "#") {
                continue;
            }
            if (/^[A-Za-z_][\w.-]*:(?:\s|$)/.test(t)) {
                keys++;
            } else if (/^-\s+\S/.test(t) || t === "-") {
                seq++;
            } else if (/^\s+[\w.-]+:\s/.test(l)) {
                keys++;
            } else if (/^\s*-\s+[\w.-]+:\s/.test(l) || /^\s*-\s+/.test(l)) {
                seq++;
            } else {
                other++;
            }
        }
        if (other > 0 || keys < 1) {
            return false;
        }
        if (keys + seq < 2) {
            return false;
        }
        // "C:/path" or "key: value;" style is not YAML
        if (/:\/|;\s*$/.test(text)) {
            return false;
        }
        return true;
    }

    // Makefile: rules with recipes that are NOT tab-indented (space or
    // single-char indented recipes are common in pasted snippets), "$(...)"
    // variables and functions, and GNU make conditionals / directives.
    var RE_MAKE_TARGET = /^([A-Za-z0-9_.%/$()-]+(?:\s+[A-Za-z0-9_.%/$()-]+)*)\s*:(?![:=])\s*([^\n#]*)$/;
    var RE_MAKE_ASSIGN_LINE = /^(?:export\s+|override\s+)?([A-Za-z_][\w.-]*)\s*(\+=|::=|:=|\?=|!=|=)\s*(\S.*)?$/;
    var RE_MAKE_VAR_NAME = /^(?:CFLAGS|CXXFLAGS|LDFLAGS|ASFLAGS|CPPFLAGS|CC|CXX|LD|AR|AS|OBJCOPY|OBJDUMP|SIZE|RM|MAKE|SHELL|SRCS?|OBJS?|HDRS?|DEPS|TARGET|OUT|BIN|PREFIX|BUILD_DIR|MCU|LDSCRIPT|LIBS|LIBDIR|CFILES|PROJECT_SRC_DIR|EXCLUDE_\w+|UNITTEST_\w+|APP_\w+|\w+_(?:FILES|DIR|FLAGS|CFLAGS|LDFLAGS|SRCS?|OBJS?|HDRS?))$/;
    var RE_MAKE_RECIPE = /^(?:@|-|\+)?(?:\$\(|\$\{|\$[@<^?*]|rm|del|echo|cp|mv|mkdir|rmdir|gcc|cc|clang|ar|ranlib|ld|as|objcopy|objdump|strip|make|cmake|ninja|touch|cat|cd|install|sh|bash|python3?|perl|sed|awk|grep|find|tar|gzip|ln|true|printf|test|\[)\b/;
    var RE_MAKE_STRONG_DIRECTIVE = /^\s*(?:\.PHONY|\.SUFFIXES|\.DEFAULT|vpath|ifeq|ifneq|ifdef|ifndef)\b/m;
    var RE_MAKE_FUNCS = /\$\((?:foreach|filter-out|filter|wildcard|patsubst|subst|addprefix|addsuffix|dir|notdir|basename|suffix|firstword|lastword|word|words|shell|call|eval|info|warning|error|origin|findstring|if|or|and|strip|realpath|abspath|sort|value|join|wordlist|guile|file)\b/g;

    function isMakefileVars(text, lines) {
        // Windows batch (setlocal / %VAR%) is not make
        if (/^\s*@?echo\s+off\b/im.test(text) || /^\s*setlocal\b/im.test(text)) {
            return false;
        }
        // a recipe-looking line must not be C / JS / shell control flow
        function recipeOk(line) {
            var r = trim(line);
            return r !== "" && !/^#/.test(r) && !/^(?:\{|\}|if\b|else\b|for\b|while\b|return\b|switch\b|case\b|break\b|continue\b)/.test(r) && !/[;{}]\s*$/.test(r);
        }
        if (countOf(text, RE_MAKE_FUNCS) >= 1) {
            return true;
        }
        if (RE_MAKE_STRONG_DIRECTIVE.test(text)) {
            return true;
        }
        // (the following one-line forms only apply to short, purely make-shaped blocks:
        // no shell prompts/heredocs, no "=== Banner ===" logs, no commands with shell operators)
        var plainBlock = !/^\s*(?:===+|---+)\s|^\s*\[\w+\]\s|@[\w.-]+:\S+\$|\|\s*(?:awk|sed|grep|sort|uniq|cut|tr|head|tail|wc|tee|xargs)\b|&&|;;|\b(?:then|fi|done|esac)\b/m.test(text);
        // variable-target rule with a make assignment:
        //   "jar_file = parser.jar\n$(jar_file): $(class_files)"
        if (plainBlock && /^\$\([A-Za-z_][\w.-]*\)\s*:\s*\S/m.test(text) && /^[A-Za-z_][\w.-]*\s*[:?+]?=\s*\S/m.test(text) && !/[;{}]\s*$/m.test(text)) {
            return true;
        }
        // "objects = fun1.o fun2.o main.o"  /  "OBJS := a.o b.o"  (whole line is the assignment)
        if (plainBlock && /^\s*(?:export\s+)?[A-Za-z_]\w*\s*(?::=|\+=|\?=|=)\s*(?:[\w./%-]+\.(?:o|obj|a|so)[ \t]*)+$/m.test(text) && !/[;{}]\s*$/m.test(text)) {
            return true;
        }
        // "fun1 : fun1.o fun2.o main.o"  (whole line is target + .o dependencies; single-space "a: b" prose is excluded by the .o requirement)
        if (plainBlock && countOf(text, /^[A-Za-z_][\w./%-]*[ \t]*:[ \t]*(?:[\w./%-]+\.(?:o|obj|a|so)[ \t]*)+$/gm) >= 1 && !/[;{}]\s*$/m.test(text)) {
            return true;
        }
        // one-line rule with the recipe on the same line: "clean: rm edit $(objects)"  /  "target : dependency <TAB>command"
        if (plainBlock && /^[A-Za-z_][\w./%-]*\s*:\s*(?:rm|rmdir|del|echo|cp|mv|mkdir|cc|gcc|clang|make|cd|touch|cat|install|true|@\S|\$\(|\$\{)[^\n;{}]*$/m.test(text)) {
            return true;
        }
        if (plainBlock && /^[A-Za-z_][\w./%-]*\s*:\s*\S[\w./%-]*(?:\s+\S+)*\s+<TAB>\S/m.test(text)) {
            return true;
        }
        // "target: deps" followed by indented recipes (tab, spaces or one space)
        var plainRecipe = false;
        var dollarRecipe = false;
        for (var i = 0; i < lines.length; i++) {
            if (/^\s/.test(lines[i])) {
                continue;
            }
            var m = RE_MAKE_TARGET.exec(lines[i]);
            if (!m) {
                continue;
            }
            var target = m[1];
            var deps = trim(m[2]);
            var depLike = /\.(?:o|c|h|cpp|s|S)\b|%/.test(deps) || /%|\.o$/.test(target);
            for (var j = i + 1; j < lines.length; j++) {
                if (/^\s*$/.test(lines[j]) || /^\s*#/.test(lines[j])) {
                    continue; // blank lines and comments may sit between target and recipe
                }
                if (!/^\s+\S/.test(lines[j])) {
                    break; // next top-level line ends the rule's recipe block
                }
                if (!recipeOk(lines[j])) {
                    continue;
                }
                var recipe = trim(lines[j]);
                if (/\$[@<^?*]/.test(recipe) || /\$[({][A-Za-z_][\w.-]*[)}]/.test(recipe)) {
                    dollarRecipe = true;
                } else if (RE_MAKE_RECIPE.test(recipe) && (depLike || /^(?:clean|all|install|test|distclean|run|debug|release)$/.test(target))) {
                    plainRecipe = true;
                }
            }
        }
        if (dollarRecipe || plainRecipe) {
            return true;
        }
        // assignments: += := ?= are make syntax; a block of "name = value"
        // lines that reference other $(vars) or mix known make variable names
        // (CFLAGS, LDFLAGS, SRCS ...) is make as well
        var simpleRefs = countOf(text, /\$[({][A-Za-z_][\w.-]*[)}]/g);
        var makeOps = 0;
        var knownVar = 0;
        var assignLines = 0;
        for (var k = 0; k < lines.length; k++) {
            var am = RE_MAKE_ASSIGN_LINE.exec(lines[k]);
            if (!am) {
                continue;
            }
            // "d_ptr += tocopy;" / "w_ptr = btw;" are C statements, not make assignments
            if (/;[ \t]*(?:\/\/.*|\/\*.*)?$/.test(trim(am[3] || "")) || /->/.test(lines[k])) {
                continue;
            }
            assignLines++;
            if (am[2] !== "=") {
                makeOps++;
            }
            if (RE_MAKE_VAR_NAME.test(am[1]) && am[2] !== "=") {
                knownVar++;
            }
        }
        if (makeOps >= 1 && assignLines >= 2) {
            return true;
        }
        if (knownVar >= 1 && varRefsTotal(text) >= 1 && !/[;{}]\s*$/m.test(text)) {
            return true;
        }
        if (simpleRefs >= 1 && assignLines >= 2 && !/[;{}]\s*$/m.test(text) && !/^\s*(?:export\s+)?\w+=\$\([a-z]+\s/m.test(text)) {
            return true;
        }
        return false;
    }

    function varRefsTotal(text) {
        return countOf(text, /\$[({][A-Za-z_][\w.-]*[)}]|\$[@<^?*+]/g);
    }

    /* ------------------------------------------------------------------ */
    /* Rule layer                                                          */
    /* ------------------------------------------------------------------ */

    function byRules(text, hljs) {
        var trimmed = trim(text);
        if (!trimmed) {
            // nothing to infer from: leave the block untouched
            return result("", "empty");
        }
        var lines = trimmed.split(/\r?\n/);
        var first = lines[0].trim();

        // JSON document (valid and looks like structured data)
        if ((trimmed.charAt(0) === "{" || trimmed.charAt(0) === "[") && trimmed.length <= 400000) {
            if (/"[\w@$#.-]+"\s*:/.test(trimmed) || /^\s*\[\s*(?:\{|\[|"|-?\d)/.test(trimmed)) {
                try {
                    JSON.parse(trimmed);
                    return result("json", "json");
                } catch (e) {
                    // not JSON
                }
            }
        }

        // Mermaid
        if (/^(?:graph|flowchart)\s+(?:TD|TB|LR|RL|BT)\b|^sequenceDiagram\b|^classDiagram\b|^stateDiagram(?:-v2)?\b|^erDiagram\b|^gantt\b|^journey\b|^mindmap\b|^pie\b|^gitGraph\b|^C4Context\b/.test(first)) {
            return result("mermaid", "mermaid");
        }

        // Diff
        if (RE_DIFF_HEAD.test(trimmed) && /^\+\+\+ |^@@ /m.test(trimmed)) {
            return result("diff", "diff");
        }

        // Tool output first: gcc/ld diagnostics can contain C fragments
        if (RE_OBJDUMP.test(trimmed)) {
            return result("plaintext", "objdump");
        }
        if ((RE_ERROR.test(first) || RE_LD_ERROR.test(first) || RE_NOTE_QUOTE.test(first) || RE_WARNING.test(first)) && !/[;{}]\s*$/m.test(trimmed)) {
            return result("plaintext", "diagnostic");
        }
        if (RE_ASM_SRC_LINE.test(first) && !/[;{}]/.test(trimmed)) {
            return result("plaintext", "diagnostic");
        }
        // gcc transcript: "main.c: In function ‘main’:\nmain.c:11:9: warning: ...\n   p = testFun();\n   ^"
        if (/^\S+:\s+In (?:function|member function|constructor|destructor|lambda function)\b/.test(first) && /^\S+:\d+(?::\d+)?:\s*(?:warning|error|note):/m.test(trimmed)) {
            return result("plaintext", "diagnostic");
        }

        // XML / HTML
        if (/^<\?xml\b/i.test(trimmed)) {
            return result("xml", "xml");
        }
        if (/^<!doctype\s+html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed)) {
            return result("html", "html");
        }

        // LaTeX
        if (RE_LATEX.test(trimmed)) {
            return result("latex", "latex");
        }

        // ARM / x86 assembly
        var asm = isAsm(trimmed, lines);
        if (asm) {
            return result(asm, "asm");
        }

        // Linker script
        if (isLinkerScript(trimmed)) {
            return result("plaintext", "linker-script");
        }
        // IAR ILINK configuration fragments: "place at address mem: 0x29000 { readonly section .x };"
        if (/^\s*place\s+at\s+address\s+(?:mem|rom)\s*:/mi.test(trimmed) || /^\s*define\s+(?:symbol|block|region|memory)\b[^\n]*\{/m.test(trimmed) && /\b(?:readonly|readwrite|zeroinit)\s+section\b/.test(trimmed)) {
            return result("plaintext", "linker-script");
        }
        // one-line linker command or bare "ASSERT(...)" with Chinese placeholder
        if (/^\s*(?:PROVIDE(?:_HIDDEN)?|ASSERT|KEEP)\s*\(/.test(first) && !/[;{}]/m.test(trimmed)) {
            return result("plaintext", "linker-script");
        }
        if (/^\.\w+\s*:\s*\{|\}\s*>\s*[A-Z]\w*(?:\s+AT>\s*[A-Z]\w*)?\s*$|^\s*\.\w+\s+0x[0-9a-f]+\s+0x[0-9a-f]+/mi.test(trimmed) && !/[;]\s*$/m.test(trimmed)) {
            return result("plaintext", "linker-script");
        }

        // CMake
        if (RE_CMAKE_STRONG.test(trimmed) || (RE_CMAKE_WEAK_SAFE.test(trimmed) && RE_CMAKE_BLOCK.test(trimmed))) {
            return result("cmake", "cmake");
        }
        // inline CMake statements: if(NOT X)message(FATAL_ERROR "...") \n endif()
        if (RE_CMAKE_INLINE.test(trimmed) && /^\s*endif\s*\(\s*\)\s*$/m.test(trimmed)) {
            return result("cmake", "cmake");
        }
        if (RE_CMAKE_SYSTEM_VAR.test(trimmed) && /^\s*(?:if|elseif|foreach|set|message|list|string)\s*\(/m.test(trimmed) && /^\s*endif\s*\(/m.test(trimmed)) {
            return result("cmake", "cmake");
        }

        // XDC / SDC timing & pin constraints and Tcl scripts → tcl
        if (RE_FPGA_CONSTRAINT.test(trimmed) || (RE_TCL_BRACKET.test(trimmed) && countOf(trimmed, RE_QPROPERTY) >= 2) || (countOf(trimmed, RE_TCL_LINE) >= 3 && RE_TCL_BRACKET.test(trimmed))) {
            return result("tcl", "tcl");
        }

        // ARM scatter-loading description (armlink): "LR_IROM1 0x08000000 0x00010000 { ... }"
        if (/^\s*LR_[A-Z]\w*\s+0x[0-9a-fA-F]+\s+0x[0-9a-fA-F]+\s*(?:;[^\n]*)?\s*\{/m.test(trimmed) || (/^\s*(?:LR|ER)_[A-Z]\w*\s+0x[0-9a-fA-F]+\s+0x[0-9a-fA-F]+/m.test(trimmed) && /\b(?:RESET|ANY|RW_IRAM|RO|RW|ZI)\b/i.test(trimmed) && !/;[ \t]*$/m.test(trimmed))) {
            return result("plaintext", "scatter");
        }

        // Dockerfile
        if (/^FROM\s+\S+/m.test(trimmed) && /^(?:RUN|COPY|CMD|ENTRYPOINT|WORKDIR|ENV|ADD|EXPOSE|ARG|VOLUME)\s+/m.test(trimmed)) {
            return result("dockerfile", "dockerfile");
        }

        // Makefile
        if (RE_MAKE_ASSIGN.test(trimmed) && /^[\w./%-]+\s*:\s*[^\n]*$/m.test(trimmed) && /^\t\S/m.test(trimmed)) {
            return result("makefile", "makefile");
        }
        if (/^(?:[A-Z][A-Z0-9_]*FLAGS|CC|CXX|LD|AR)\s*\+=\s*\S/m.test(trimmed) && lines.length <= 2 && !/\$[({]/.test(trimmed)) {
            return result("makefile", "makefile");
        }
        if (isMakefileVars(trimmed, lines)) {
            return result("makefile", "makefile");
        }

        // Shell
        if (isShell(trimmed)) {
            return result("bash", "shell");
        }

        // TOML: a [table] header plus = assignments whose values are TOML
        // shaped (quoted, boolean, number, array or inline table) — plain
        // "key = value" config files stay INI.
        if (/^\s*\[+\s*[\w.-]+\s*\]+\s*$/m.test(trimmed) && !/;\s*$/m.test(trimmed)) {
            var tomlStrong = 0;
            var tomlPlain = 0;
            var otherValues = 0;
            for (var li = 0; li < lines.length; li++) {
                var kv = /^\s*([\w-]+)\s*=\s*(.*)$/.exec(lines[li]);
                if (!kv) {
                    continue;
                }
                var v = trim(kv[2]);
                if (v === "") {
                    continue;
                }
                if (/^(?:"[^"]*"|'[^']*'|true|false|\[[^\]]*\]|\{[^}]*\})$/.test(v)) {
                    tomlStrong++;
                } else if (/^\d+(?:\.\d+)?$/.test(v)) {
                    tomlPlain++;
                } else {
                    otherValues++;
                }
            }
            // INI files mostly hold bare strings or numbers; TOML shows quoted
            // values, booleans, arrays or inline tables (or [[array-of-tables]]).
            if (tomlStrong >= 1 && otherValues === 0) {
                return result("toml", "toml");
            }
            if (tomlPlain >= 1 && otherValues === 0 && /^\s*\[\[\s*[\w.-]+\s*\]\]\s*$/m.test(trimmed)) {
                return result("toml", "toml");
            }
        }

        // YAML
        if (isYaml(trimmed)) {
            return result("yaml", "yaml");
        }

        // INI / properties: dotted or slashed keys and "=" values, optionally with "#" comments.
        //   "net.ipv4.ip_forward = 1"  /  "Network/address=dhcp"  /  "# 指定端口号\ndtp.port=8443"
        var iniKv = /^[A-Za-z_][\w-]*(?:[.\/][\w-]+)+\s*=(?!=|>)\s*\S[^\n]*$/;
        var iniCode = lines.map(function (l) { return l.trim(); }).filter(function (l) { return l !== "" && l.charAt(0) !== "#"; });
        if (iniCode.length >= 1 && iniCode.every(function (l) { return iniKv.test(l); }) && !/[;{}()]/.test(iniCode.join("\n"))) {
            if (!/[\u4e00-\u9fff]/.test(trimmed) || /^#.*[\u4e00-\u9fff]/m.test(trimmed)) {
                return result("ini", "ini");
            }
        }

        // Ruby: CMock configuration and hash-rocket / symbol fragments
        if (/^[a-z_]\w*\s*=\s*C[Mm]ock\.new\s*\([^\n]*\)\s*$/.test(trimmed)) {
            return result("ruby", "ruby");
        }
        // hash-rocket option hash: "{ :attributes => [...], :when_ptr: :compare }"
        if (/^\{\s*:[a-z_]\w*\s*=>[^\n]*:[a-z_]\w*\s*(?:=>|:)\s*[^\n]*\}$/.test(trimmed)) {
            return result("ruby", "ruby");
        }
        if (!/[;{}]/.test(trimmed)) {
            var rubyLines = lines.filter(function (l) { return l.trim() !== ""; });
            var rubySym = /^\s*:[a-z_]\w*:(?:\s+\S.*)?$/;
            var rubyItem = /^\s*-\s+\S+\s*$/;
            if (rubyLines.length >= 2 && rubyLines.filter(function (l) { return rubySym.test(l); }).length >= 2 && rubyLines.every(function (l) { return rubySym.test(l) || rubyItem.test(l); })) {
                return result("ruby", "ruby");
            }
            if (rubyLines.every(function (l) { return /^\s*[a-z_]\w*\[\s*:[a-z_]\w*\s*\]\s*=\s*(?:'[^'\n]*'|"[^"\n]*"|\[[^\]\n]*\]|-?\d+|true|false|nil)\s*$/.test(l); })) {
                return result("ruby", "ruby");
            }
        }

        // Lua calls annotated with "--" comments: m_init("DETPULSE")  --进入D1测量脉冲模式
        var luaLines = lines.filter(function (l) { return l.trim() !== ""; });
        if (luaLines.length >= 2 && luaLines.every(function (l) { return /^\s*(?:[A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*\s*=\s*)?[A-Za-z_]\w*\s*\([^)\n]*\)\s+--(?!>)[^\n]*$/.test(l); }) && !/[;{}]/.test(trimmed)) {
            return result("lua", "lua");
        }

        // Clearly not source code at all
        if (looksLikeToolText(trimmed)) {
            return result("plaintext", "text");
        }
        if (looksLikeListing(trimmed)) {
            return result("plaintext", "listing");
        }

        return null;
    }

    /* ------------------------------------------------------------------ */
    /* Scoring layer                                                       */
    /* ------------------------------------------------------------------ */

    // Each candidate is only eligible when at least one of its distinctive
    // constructs is present, so look-alike languages cannot steal a block.
    var GUARDS = [
        {lang: "cpp", patterns: [
            /std::/, /#include\s*<\s*(?:iostream|vector|string|map|set|unordered_map|unordered_set|memory|algorithm|thread|mutex|functional|array|optional|variant|utility|cstdio|cstdint|cstring|sstream|fstream|iomanip|bitset|tuple|chrono|atomic|future|regex|queue|stack|deque|list|numeric|iterator|type_traits|cmath|cstdlib|cassert|limits|new)\s*>/,
            /\btemplate\s*</, /\bnamespace\s+\w+\s*\{/, /\bc(?:out|in|err)\b\s*<<|\bc(?:out|in|err)\b\s*;/, /\b(?:public|private|protected)\s*:/,
            /\bclass\s+\w+[^;{}]*\{/, /\bvirtual\s+[\w:*&<>\s]+\s*\(/, /\bnullptr\b/, /\bconstexpr\b/, /\bnoexcept\b/, /\busing\s+namespace\b/, /\bstd\s*;/, /^\s*(?:[\w:*&<>]+\s+)*~?(?:[A-Za-z_]\w*::)*~[A-Za-z_]\w*\s*\(\s*\)\s*(?:\{|;)/m, /\boperator\s*(?:new|delete|==|!=|\(\)|\[\]|->|<<|>>)/,
            /^\s*new\s*\(\s*[A-Za-z_]\w*\s*\)\s*[A-Za-z_]/m
        ]},
        {lang: "csharp", patterns: [
            /^\s*using\s+System\b/m, /\bConsole\.Write/, /\bnamespace\s+[\w.]+\s*\{/, /\bstatic\s+void\s+Main\s*\(/, /\bstring\s*\[\s*\]\s+args\b/,
            /\{\s*get;\s*(?:set|init);\s*\}/, /\bforeach\s*\(\s*(?:var|string|int)\b/, /\bpublic\s+(?:sealed\s+)?class\s+\w+\s*:/
        ]},
        {lang: "java", patterns: [
            /\bpublic\s+(?:final\s+)?class\s+\w+/, /\bSystem\.out\.print/, /^\s*import\s+java\./m, /^\s*package\s+[\w.]+\s*;/m,
            /@Override\b/, /\bpublic\s+static\s+void\s+main\s*\(/, /\bString\s*\[\s*\]/, /\bnew\s+(?:ArrayList|HashMap|StringBuilder|String)\s*\(/, /\bthrows\s+\w+/
        ]},
        {lang: "kotlin", patterns: [
            /^\s*fun\s+\w+\s*\(/m, /^\s*(?:val|var)\s+\w+\s*(?::\s*[\w<>?]+)?\s*=/m, /\bdata\s+class\b/, /\bcompanion\s+object\b/, /\blateinit\b/, /\bwhen\s*\([^)]*\)\s*\{/
        ]},
        {lang: "scala", patterns: [
            /^\s*object\s+\w+\s*(?:extends[^{]*)?\{/m, /^\s*trait\s+\w+/m, /\bcase\s+class\b/, /\bdef\s+\w+\s*(?:\[[^\]]*\])?\s*\([^)]*\)\s*:\s*[\w\[\]]+\s*=/, /\bimplicit\b/
        ]},
        {lang: "go", patterns: [
            /^\s*package\s+\w+\s*$/m, /^\s*func\s+(?:\([^)]*\)\s*)?\w+\s*\(/m, /\bimport\s+(?:"|\()/,
            /^\s*(?:if\s+|for\s+|switch\s+)?[a-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*\s*:=\s*(?!\$)/m,
            /\bfmt\.\w+/, /\bdefer\s/, /\bgo\s+func\b/, /\bchan\s+\w+/, /`json:"/
        ]},
        {lang: "rust", patterns: [
            /^\s*(?:pub\s+)?(?:async\s+)?fn\s+\w+\s*[<(]/m, /\blet\s+mut\s+\w+/, /\bprintln!\s*\(/, /^\s*use\s+std::/m, /\bimpl\s+\w+/, /#\[derive\b/,
            /\bVec</, /\b&str\b/, /\bString::/, /\bResult</, /\bOption</, /\.unwrap\(\)/, /\bmatch\s+[\w.]+\s*\{[\s\S]*=>/
        ]},
        {lang: "python", patterns: [
            /^\s*(?:async\s+)?def\s+\w+\s*\([^)]*\)\s*(?:->\s*[^:]+)?:\s*$/m, /^\s*(?:import\s+[\w.]+(?:\s+as\s+\w+)?\s*$|from\s+[\w.]+\s+import\s+)/m,
            /^\s*elif\b[^;{}]*:\s*$/m, /^\s*(?:if|for|while|with|try|except|class)\b[^;{}]*:\s*$/m, /\bif\s+__name__\s*==/, /\bself\.\w+/, /\bprint\s*\(/, /\blambda\s/
        ]},
        {lang: "typescript", patterns: [
            /:\s*(?:string|number|boolean|any|void|unknown|never|object|bigint|symbol)\b[;\s,)\]}|=]/, /\binterface\s+\w+\s*(?:<[^>]*>)?\s*(?:extends[^{]*)?\{/,
            /^\s*(?:export\s+)?type\s+\w+(?:<[^>]*>)?\s*=/m, /\bimplements\s+\w+/, /\breadonly\s+\w+/, /\benum\s+\w+\s*\{/, /\bas\s+(?:const|string|number|any|unknown)\b/
        ]},
        {lang: "javascript", patterns: [
            /^\s*(?:export\s+)?(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=[^=>]/, /\bfunction\s+\w*\s*\(/, /(?:^|[^=!<>])=>(?!>)/m, /\bconsole\.\w+/, /\brequire\s*\(/, /\bmodule\.exports\b/,
            /^\s*(?:export\s+(?:default|const|function)|import\s+.+\s+from\s+["'])/m, /(?:^|[^=!])===|!==(?:[^=]|$)/m, /\bdocument\.\w+/, /\bwindow\.\w+/, /\.then\s*\(/, /\bnew\s+Promise\s*\(/, /\bJSON\.\w+/
        ]},
        {lang: "php", patterns: [/<\?php/, /\$\w+\s*->\s*\w+/, /\becho\s+["']/]},
        {lang: "ruby", patterns: [
            /^\s*def\s+[\w.?!]+(?:\s*\([^)]*\))?\s*$/m, /^\s*end\s*$/m, /\bputs\s+/, /\brequire\s+['"]/, /\bdo\s*\|[^|]+\|/, /\battr_(?:accessor|reader|writer)\b/, /^\s*require_relative\b/m
        ]},
        {lang: "swift", patterns: [
            /^\s*import\s+(?:UIKit|Foundation|SwiftUI|Combine)\b/m, /\bguard\s+let\b/, /\bif\s+let\b/, /^\s*(?:@objc\s+)?func\s+\w+\s*\([^)]*\)\s*(?:->\s*\w+\s*)?\{/m,
            /\bstruct\s+\w+\s*:\s*\w+/, /\bextension\s+\w+/, /\bprotocol\s+\w+\s*\{/
        ]},
        {lang: "dart", patterns: [
            /^\s*import\s+['"]package:/m, /\bvoid\s+main\s*\(\s*\)/, /\bStatelessWidget\b/, /\bStatefulWidget\b/, /\bWidget\s+build\s*\(/, /\bFuture</, /@override\b/, /\bBuildContext\b/
        ]},
        {lang: "lua", patterns: [
            /^\s*local\s+\w+\s*=/m, /^\s*function\s+[\w.:]*\s*\(/m, /\bthen\s*$/m, /\bnil\b/, /^\s*end\s*$/m, /--\[\[/
        ]},
        {lang: "perl", patterns: [
            /\bmy\s+[$@%]\w+/, /=~\s*(?:\/|s\/|tr\/)/, /^\s*use\s+(?:strict|warnings)\s*;/m, /^\s*sub\s+\w+\s*\{/m, /\bprint\s+["']/
        ]},
        {lang: "r", patterns: [/<-/, /^\s*library\s*\(/m, /\bdata\.frame\s*\(/, /\bfunction\s*\(\s*\w*[^)]*\)\s*\{/]},
        {lang: "bash", patterns: [
            /^\s*(?:export\s+)?[A-Za-z_]\w*=\S+\s*$/m, /\$\{?\w+\}?/, /\b(?:if|while)\s+\[\[?/, /^\s*(?:fi|done|esac)\s*$/m, /\becho\s+["'$-]/, /\|\s*[a-z]+/
        ]},
        {lang: "powershell", patterns: [
            /\b(?:Get|Set|New|Remove|Write|Invoke|Start|Stop|Test|Import|Export)-[A-Z]\w+/, /\$env:/, /\[Parameter\b/, /^\s*param\s*\(/m, /\$_\b/, /\bWrite-Host\b/
        ]},
        {lang: "dos", patterns: [/^\s*@echo\s+off\b/im, /^\s*@?rem\s+/im, /%[A-Za-z_]\w*%/, /^\s*setlocal\b/im, /\bif\s+exist\b/i]},
        {lang: "sql", patterns: [
            /^\s*(?:SELECT\b[\s\S]*\bFROM\b|INSERT\s+INTO\b|UPDATE\s+\w+\s+SET\b|DELETE\s+FROM\b|CREATE\s+(?:TABLE|INDEX|VIEW|DATABASE)\b|ALTER\s+TABLE\b|DROP\s+TABLE\b|PRAGMA\s+\w+)/im
        ]},
        {lang: "html", patterns: [/<\/?(?:html|head|body|div|span|p|a|script|style|meta|link|ul|ol|li|table|tr|td|th|h[1-6]|img|input|form|button|section|article|header|footer|nav|pre|code|label|select|option|textarea)\b[^>]*>/i]},
        {lang: "xml", patterns: [/<([A-Za-z_][\w:.-]*)\b[^>]*>[\s\S]*<\/\1\s*>/, /^\s*<\?xml\b/i]},
        {lang: "css", patterns: [/@media\b|@keyframes\b|@import\b|@font-face\b/, /\b(?:color|background(?:-color)?|margin|padding|display|font-size|font-family|font-weight|width|height|border|position|top|left|right|bottom|flex|justify-content|align-items|gap|grid|opacity|z-index|overflow|cursor|line-height|text-align|transition|transform|box-shadow|border-radius)\s*:\s*[^;{}]+;/]},
        {lang: "markdown", patterns: [/^#{1,6}\s+[A-Za-z\u4e00-\u9fff]/m, /^\s*[-*+]\s+\S.*$/m, /\[[^\]]+\]\([^)]+\)/, /!\[[^\]]*\]\([^)]+\)/, /\*\*[^*\n]+\*\*/]},
        {lang: "ini", patterns: [/^\s*\[[\w ."-]+\]\s*$/m]},
        {lang: "verilog", patterns: [/\bmodule\s+\w+\s*(?:#\s*\(|\([^)]*\)\s*;)/, /\bendmodule\b/, /\balways\s*@/]},
        {lang: "vhdl", patterns: [/\bentity\s+\w+\s+is\b/, /\barchitecture\s+\w+\s+of\b/, /\bend\s+(?:architecture|process|entity)\b/]},
        {lang: "matlab", patterns: [/^\s*function\s+(?:\[[^\]]*\]\s*=\s*|\w+\s*=\s*)?\w+\s*\(/m, /\bdisp\s*\(/, /^\s*%/m]},
        {lang: "lisp", patterns: [/^\s*\(\s*(?:defun|defvar|defparameter|defmacro|lambda|let|let\*|cond|car|cdr|cons|set!|setq)\b/m]},
        {lang: "scheme", patterns: [/^\s*\(\s*(?:define|lambda|let|let\*|cond|car|cdr|cons|set!|begin|display)\b/m]},
        {lang: "haskell", patterns: [/^\s*main\s*=\s*do\b/m, /^\s*\w+\s*::\s*[\w\[\]() ->]+\s*$/m]},
        {lang: "ocaml", patterns: [/^\s*let\s+rec\s+\w+/m, /\bmatch\s+[\s\S]*?\bwith\b/]},
        {lang: "fortran", patterns: [/^\s*(?:program|subroutine|function|module)\s+\w+/im, /\bimplicit\s+none\b/i]},
        {lang: "elixir", patterns: [/^\s*defmodule\s+[\w.]+\s+do\b/m, /\|>/, /^\s*defp?\s+\w+/m]},
        {lang: "erlang", patterns: [/^-module\(\w+\)\./m, /^-export\(/m]}
    ];

    // Constructs that exist in C++ but not in C.
    var CPP_ONLY = /\bstd::|\btemplate\s*<|\bnamespace\s+\w+\s*\{|\b(?:cout|cin|cerr)\b|\bclass\s+\w+[^;{}]*\{|\bnullptr\b|\bconstexpr\b|\busing\s+namespace\b|\bpublic\s*:|\bprivate\s*:|\bprotected\s*:|\bvirtual\b|\bnew\s+\w+|\bdelete\s*(?:\[\s*\])?\s+\w+|\btry\s*\{|\bcatch\s*\(|\bdelete\s*(?:\[\s*\])?\s+\w+\s*;|\bnew\s*\(\s*\w+\s*\)/;

    // Type-level constructs that distinguish TypeScript from JavaScript.
    var TS_TYPE_PATTERNS = [
        /(?:^|[,(\[{])\s*(?:const|let|var|readonly|public|private|protected)\s+[A-Za-z_$]\w*\??\s*:\s*(?:string|number|boolean|any|void|unknown|never|object|bigint|symbol)\b\s*[;,)\]}|=]/m,
        /(?:^|[,(\[{])\s*[A-Za-z_$]\w*\??\s*:\s*(?:string|number|boolean|any|void|unknown|never|object|bigint|symbol)\b\s*[;,)\]}|=]/m,
        /^\s*(?:export\s+)?(?:interface|type)\s+[A-Z]\w+/m,
        /\bimplements\s+\w+/, /\breadonly\s+\w+/, /\benum\s+\w+\s*\{/, /\bas\s+(?:const|string|number|any|unknown)\b/
    ];
    var MD_PATTERNS = [/^#{1,6}\s+[A-Za-z\u4e00-\u9fff].*$/m, /^\s*[-*+]\s+\S.*$/m, /\[[^\]]+\]\([^)]+\)/, /!\[[^\]]*\]\([^)]+\)/, /\*\*[^*\n]+\*\*/];
    var RE_INI_SECTION = /^\s*\[[\w ."-]+\]\s*$/m;
    var RE_KV_LINE = /^\s*[\w.-]+\s*=\s*.+$/m;
    // Languages that need at least one hit but score only through highlight.js.
    // (The list is kept separate from GUARDS: these never add a flat bonus.)

    // C is the fallback for C-like code; it needs real evidence so fragments
    // such as "x = 1" are not forced to a language.
    var C_STRONG = [
        /#include\s*[<"]/, /#define\b/, /^\s*#\s*(?:if|ifdef|ifndef|elif|else|endif|pragma|error|warning|undef|line)\b/m, /\btypedef\b/, /\bstruct\b/, /\bunion\b/, /\benum\b/,
        /\b(?:u?int(?:8|16|32|64)_t|size_t|ssize_t|ptrdiff_t|uint|uchar|ulong)\b/, /__attribute__/, /__asm/, /\b(?:__DSB|__ISB|__DMB|__NOP|__WFI|__WFE|__SEV|__disable_irq|__enable_irq|__get_\w+|__set_\w+|__IO|__I|__O|__weak|__packed|__INLINE)\b/,
        /\b(?:static_assert|_Static_assert)\b/, /\bvolatile\b/, /\bstatic\s+(?:inline|void|const|struct|volatile|uint|int)\b/, /\bextern\b/,
        /\b[A-Z][A-Z0-9_]{2,}\s*->\s*[A-Z_]/, /^\s*#\s*pragma\b/m, /\b_Generic\b/,
        /^\s*(?:static\s+|extern\s+|const\s+|volatile\s+|unsigned\s+|signed\s+|inline\s+|long\s+)*(?:int|char|void|float|double|long|short|bool|unsigned|signed)\s+\*?\s*[A-Za-z_]\w*\s*(?:[=;,\[(])/m,
        // uppercase macro call on __UPPER_CASE symbols: DEQUEUE(__QUEUE, __ADDR,...)
        /^\s*[A-Z][A-Z0-9_]{3,}\s*\(\s*__[A-Z][A-Z0-9_]+/m
    ];
    var C_MEDIUM = [
        /\b[A-Za-z_]\w*\s*->\s*\w+/, /\bsizeof\b/, /\(void\)/, /\bNULL\b/, /"%[-+ #0-9.*]*(?:l|ll|h|z)?[diuoxXfFeEgGcspn%]"/,
        /\b0x[0-9a-fA-F]+[uUlL]+\b/, /\b[A-Z]\w*(?:_[A-Z]\w*)+\s*\(/, /\b[a-z_]\w*_t\b/, /\b[A-Z]\w*(?:_[A-Z]\w*)+\b/, /\b(?:const\s+)?[A-Za-z_]\w*\s*\*\s*(?:const\s+|volatile\s+)?[A-Za-z_]\w*\s*(?:[;=,\[)]|$)/m,
        /\b(?:printf|fprintf|sprintf|snprintf|malloc|free|memset|memcpy|strlen|strcpy|strcmp|fopen)\s*\(/,
        /\b[a-z_]\w*\s*\(\s*"[^"]*%[^"]*"\s*,/, /\b0x[0-9a-fA-F]+[uUlL]*\b/, /\{\s*\.[a-zA-Z_]\w*\s*=/, /\b\w+\s*(?:&=|\|=|\^=|<<=|>>=)/, /\b\d+\.\d+[fFlL]\b/,
        // adjacent string literals with a format specifier: printf("a" " = %d\n", x)
        /"[^"\n]*"\s+"[^"\n]*%[-+ #0-9.*]*(?:l|ll|h|z)?[diuoxXfFeEgGcspn]/,
        // X-macro table entries: X(ERR_NONE, 0, "No error") / X(EVENT_UART_RX, 2)
        /^\s*[A-Z]\w*\(\s*[A-Z][A-Z0-9_]+(?:\s*,\s*(?:-?\d+|"[^"]*"|[A-Z][A-Z0-9_]*)){1,3}\s*\)\s*$/m,
        // uppercase macro call with a string argument: TODO("...")
        /^\s*[A-Z][A-Z0-9_]{2,}\s*\(\s*"[^"]*"\s*\)\s*;?\s*$/m,
        // C declaration with a project type: Packet pkt;  HostInfo* phinfo;  UINT32 BPB_Sector_No;
        /^\s*(?:const\s+|static\s+|volatile\s+|extern\s+)*[A-Z]\w*(?:_t)?\s*\*?\s*[a-z_]\w*(?:\s*\[[^\]]*\])?\s*;\s*(?:\/\/[^\n]*|\/\*.*\*\/)?\s*$/m,
        // typedef-named declaration: pFunction Jump_To_Application;  QUEUE_HandleTypeDef qUartTx;
        /^\s*[a-z]\w*_t\s+[a-z_]\w*\s*;\s*(?:\/\/[^\n]*)?\s*$/m,
        /^\s*[a-z][A-Za-z0-9]*[A-Z]\w*\s+[a-z_]\w*\s*;\s*(?:\/\/[^\n]*)?\s*$/m,
        // member calls: plc_curr_rte->init_dio();  lcd->Clear();  u8g2.drawPixel(x, y);
        /^\s*[A-Za-z_]\w*(?:\s*(?:->|\.)\s*[A-Za-z_]\w*)+\s*\([^;\n]*\)\s*;\s*(?:\/\/[^\n]*)?\s*$/m,
        /^\s*[A-Za-z_]\w*\s*->\s*[A-Za-z_]\w*\s*\(/,
        // C++ reference parameters: ~Object() {  int f(A& a, const B& b);
        /\(\s*(?:const\s+)?[A-Za-z_]\w*\s*[&*]\s*[a-z_]\w*\s*[,)]/,
        // UPPER_CASE_ macro calls: QUEUE_INIT(__QUEUE, ...);  CEVENT_EXPORT(...);
        /^\s*[A-Z][A-Z0-9_]{3,}\s*\(\s*&?[A-Za-z_][\w.\[\]()]*\s*(?:,[^;\n]*)?\)\s*;\s*$/m,
        // C cast expression: p = (void*)testFun();  buf = (uint8_t *)ptr;  ((struct dev *)priv)->ops
        /(?:\(\s*(?:const\s+|volatile\s+)?(?:void|unsigned\s+char|char|short|int|long|float|double|size_t|u?int(?:8|16|32|64)_t|struct\s+\w+|[A-Z]\w*_t)\s*\*+\s*\)|\b(?:uint8_t|uint16_t|uint32_t|int32_t|u8|u16|u32)\s*\*+\s*\))/,
        // char class / relational test inside a condition: ch >= '0' || ch <= '9'  /  ch[1] >= 'a'
        /(?:>=|<=|==|!=)\s*'(?:\\.|[^'\\\n])'/,
        // C loop header with braces and semicolons: for ( i=0; i<120; i++){ ... }  /  for (p=pHead; p; p=p->next){ .. }
        /^\s*for\s*\([^)]*;[^)]*;[^)]*\)\s*(?:\n\s*)?\{[^}]*\}/m,
        // assignment followed by a C statement on the same line: "half = MAXNUM/2;if ( num < MAXNUM )"
        /^\s*[A-Za-z_]\w*\s*=\s*[^;\n]+;\s*(?:if|for|while|return|switch)\s*\(/m,
        // assignment whose value has a C call / cast / sizeof / pointer reset: "offset = len/64 + !!(len%64);"
        /^\s*[A-Za-z_]\w*\s*=\s*[^=;\n]*(?:!!|sizeof\s*\(|\w+\s*\([^)\n]*\))[^;\n]*;[ \t]*$/m,
        // assignment with an arithmetic expression and a terminator: "PackNum = (total + (singleNum - 1))/singleNum ;"
        /^\s*[A-Za-z_]\w*\s*=\s*[^=;\n]*[+*\/%-][^;\n]*;[ \t]*$/m,
        // increment / decrement statement: "(*run_Cnt_CPU0_DSPR)++;"
        /^\s*(?:\(\s*\*?[A-Za-z_][\w\[\].>-]*\s*\)|[A-Za-z_]\w*(?:->\w+|\[\w+\])*)\s*(?:\+\+|--)\s*;[ \t]*$/m,
        // pointer member assignment: "pxNewTCB->uxSizeOfStack = ulStackDepth;"
        /^\s*[A-Za-z_]\w*\s*->\s*\w+\s*=\s*[^;\n]+;[ \t]*(?:\/\*[^\n]*\*\/|\/\/[^\n]*)?[ \t]*$/m,
        // macro initialised with a hex byte list: "DBR_MARK {0XEB,0X58,0X90}"
        /^\s*[A-Z][A-Z0-9_]{2,}\s*\{\s*0[xX][0-9a-fA-F]{2}(?:\s*,\s*0[xX][0-9a-fA-F]{2})+\s*\}/m,
        // C call statement: critical_operation(); / ASSERT(open_valve() == 0);
        /^\s*[A-Za-z_]\w*\s*\([^;\n]*\)\s*;\s*(?:\/\/[^\n]*|\/\*.*\*\/)?\s*$/m,
        // C control flow with a braced statement body: if (x) { a = 1; b = 2; }
        /^\s*(?:if|else\s+if|for|while|switch)\s*\([^)\n]*\)\s*(?:\n\s*)?\{[^}]*;[^}]*\}/m,
        // assignment of a numeric / hex constant with a terminating ';' (not "x = 1")
        /^\s*[a-z_]\w*\s*=\s*(?:0x[0-9a-fA-F]+|\d+[uUlL]*)\s*;\s*(?:\/\*.*\*\/|\/\/.*)?\s*$/m,
        // snake_case identifiers are typical of C firmware code
        /\b[a-z][a-z0-9]*_[a-z][a-z0-9_]*\b[\s\S]*\b[a-z][a-z0-9]*_[a-z][a-z0-9_]*\b[\s\S]*\b[a-z][a-z0-9]*_[a-z][a-z0-9_]*\b/,
        // snake_case assignment with arithmetic and parentheses:
        //   bit_word_addr = bit_band_alias_base + (byte_offset * 32) + (bit_number * 4)
        /^\s*[a-z][a-z0-9]*_[a-z0-9_]+\s*=\s*[^=;\n]*[+*\/-]\s*\(/m,
        // snake_case assignment that references another snake_case identifier
        /^\s*[a-z][a-z0-9]*_[a-z0-9_]+\s*=\s*[^=;\n]*\b[a-z]+_[a-z0-9_]+\b/m,
        // printf over the argument vector: printf(argv[argv[1]])
        /^\s*printf\s*\(\s*argv\s*\[/m,
        // uppercase macro call with __UPPER_CASE arguments: DEQUEUE(__QUEUE, __ADDR,...)
        /^\s*[A-Z][A-Z0-9_]{3,}\s*\(\s*__[A-Z][A-Z0-9_]+\s*,\s*[^;\n]*\)\s*$/m
    ];
    var C_WEAK = /\b(?:if|else|for|while|do|switch|case|default|break|continue|return|goto|void|int|char|float|double|long|short|unsigned|signed|const|sizeof|static|extern|typedef|struct|union|enum|inline|register|restrict|bool)\b/g;

    function cEvidence(text) {
        var strong = 0;
        var i;
        for (i = 0; i < C_STRONG.length; i++) {
            if (C_STRONG[i].test(text)) {
                strong++;
            }
        }
        var medium = 0;
        for (i = 0; i < C_MEDIUM.length; i++) {
            if (C_MEDIUM[i].test(text)) {
                medium++;
            }
        }
        var weakSeen = {};
        var weak = 0;
        var m;
        C_WEAK.lastIndex = 0;
        while ((m = C_WEAK.exec(text))) {
            if (!weakSeen[m[0]]) {
                weakSeen[m[0]] = true;
                weak++;
            }
        }
        // A C statement ends with ';', a block with '{' — JS/TS statements never end with ';
        // before a newline-ending '}' alone, and C has no '=>' or ': type' annotations.
        var punctuation = /;[ \t]*(?:\/\/[^\n]*)?$/m.test(text) || /\{\s*\.[A-Za-z_]/.test(text) || /^\s*(?:typedef[^\n]*|(?:static\s+|inline\s+|const\s+|volatile\s+|extern\s+)*[\w*]+\s+\w+\s*\([^)]*\)\s*)\{\s*$/m.test(text) || /\]\([^)]*\)\s*\{/.test(text) || /\}\s*;\s*$/m.test(text) || /^\s*(?:if|while|switch)\s*\([\s\S]*?\)\s*$/m.test(text) || /^\s*for\s*\([\s\S]*?\)\s*(?:\n\s*)?\{/.test(text) || /;\s*(?:if|for|while|return|switch)\s*\(/.test(text);
        var jsLike = /(?:^|[^=!<>])=>(?!>)|^\s*(?:const|let)\s+\w+\s*=\s*(?:\{|\[|null|true|false|undefined|async|await|new\s+\w+|function)|\b(?:console|window|document|process|module|exports|require)\.|\b(?:async|await)\b|(?:^|[^=!])===|!==(?:[^=]|$)/m.test(text);
        if (jsLike) {
            return strong * 2 + Math.min(medium, 3) - 4;
        }
        var evidence = strong * 2 + Math.min(medium, 3);
        // A single distinctive C-only shape is enough when the block also has C punctuation:
        //   "critical_operation();" / "Packet pkt;" (statement + ';')
        //   "for ( i=0; i<120; i++){ .... }" (loop header + '{')
        //   "half = MAXNUM/2;if ( num < MAXNUM )" (statement + ';')
        //   "if ( ch[0] >= '0' && ... )" (char comparison + if(...))
        if (medium >= 1 && punctuation) {
            evidence += 2;
        }
        // two or more distinct C-only shapes (macros, casts, declarations, 0x hex, _t types …)
        if (medium >= 2) {
            evidence += 2;
        }
        // a single non-statement shape that still needs a threshold nudge
        if (medium === 1 && !punctuation && /\b(?:void|char|short|int|long|float|double|unsigned|signed|const|static|volatile)\b/.test(text)) {
            evidence += 1;
        }
        if (weak >= 1 && punctuation) {
            evidence += 1;
        }
        if (weak >= 3 && punctuation) {
            evidence += 1;
        }
        return evidence;
    }

    function countHits(text, patterns) {
        var n = 0;
        for (var i = 0; i < patterns.length; i++) {
            if (patterns[i].test(text)) {
                n++;
            }
        }
        return n;
    }

    function relevance(hljs, text, lang) {
        if (!hljs || typeof hljs.highlight !== "function" || typeof hljs.getLanguage !== "function") {
            return 0;
        }
        try {
            if (!hljs.getLanguage(lang)) {
                return 0;
            }
            var r = hljs.highlight(text, {language: lang, ignoreIllegals: true});
            return r && typeof r.relevance === "number" ? r.relevance : 0;
        } catch (e) {
            return 0;
        }
    }

    function detect(code, hljs) {
        var raw = normSpaces(String(code == null ? "" : code).replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n"));
        var trimmed = trim(raw);
        if (!trimmed) {
            return result("", "empty");
        }
        var rule = byRules(trimmed, hljs);
        if (rule) {
            return rule;
        }

        var sample = trimmed.length > MAX_SAMPLE ? trimmed.slice(0, MAX_SAMPLE) : trimmed;
        var scored = [];
        var eligible = {};
        var i;
        for (i = 0; i < GUARDS.length; i++) {
            var g = GUARDS[i];
            var hits = countHits(sample, g.patterns);
            if (hits >= 1) {
                eligible[g.lang] = hits;
                scored.push({lang: g.lang, score: relevance(hljs, sample, g.lang) + Math.min(6, 2 + (hits - 1) * 2), hits: hits});
            }
        }
        // TypeScript subsumes the JavaScript guard: when both match, TS only
        // stays when it has type-level evidence beyond plain JS syntax.
        if (eligible.typescript && eligible.javascript) {
            var tsTypeHits = countHits(sample, TS_TYPE_PATTERNS);
            if (tsTypeHits === 0) {
                delete eligible.typescript;
                scored = scored.filter(function (s) { return s.lang !== "typescript"; });
            } else {
                delete eligible.javascript;
                scored = scored.filter(function (s) { return s.lang !== "javascript"; });
            }
        }
        // "ini" needs a [section] plus key=value lines.
        if (eligible.ini && !(RE_INI_SECTION.test(sample) && RE_KV_LINE.test(sample))) {
            delete eligible.ini;
            scored = scored.filter(function (s) { return s.lang !== "ini"; });
        }
        // "markdown" needs at least two markdown constructs.
        if (eligible.bash && !/^\s*#!\s*\/|\b(?:fi|done|esac)\b|\$\{\w+\}|\$\(/.test(sample) && !/\|s*(?:cut|grep|sed|awk|tee|sort|uniq|xargs|head|tail|tr|xxd|wc|base64)\b/.test(sample)) {
            delete eligible.bash;
            scored = scored.filter(function (s) { return s.lang !== "bash"; });
        }
        // "markdown" needs at least two markdown constructs (a leading '#' in a
        // shell script is a comment, not a heading); C comments with '* @file'
        // lines and '#include' are not markdown either.
        if (eligible.markdown && (countHits(sample, MD_PATTERNS) < 2 || /^\s*#\s*(?:include|define|ifndef|ifdef|endif|pragma)\b/m.test(sample))) {
            delete eligible.markdown;
            scored = scored.filter(function (s) { return s.lang !== "markdown"; });
        }
        // CSS needs a selector block, not just "name: value;"
        if (eligible.css && !/\{\s*(?:[^{}]*[a-z-]+\s*:[^{}]*){2,}[^{}]*\}/.test(sample) && !/@(?:media|keyframes|font-face|import)\b/.test(sample)) {
            delete eligible.css;
            scored = scored.filter(function (s) { return s.lang !== "css"; });
        }

        var cEv = cEvidence(sample);
        var cEligible = cEv >= 2;
        if (eligible.cpp && CPP_ONLY.test(sample)) {
            // a real C++ construct supersedes the C fallback
            cEligible = false;
        }
        if (cEligible) {
            scored.push({lang: "c", score: relevance(hljs, sample, "c") + Math.min(6, cEv), hits: cEv});
        }
        scored.sort(function (a, b) {
            return b.score - a.score || (a.lang === "c" ? -1 : b.lang === "c" ? 1 : 0);
        });
        var top = scored[0] || null;
        var second = scored[1] || null;
        var topOk = top && top.score >= MIN_SCORE;
        if (topOk) {
            // A non-C winner must clearly beat C when C has strong evidence.
            if (top.lang === "cpp" && cEligible && !CPP_ONLY.test(sample)) {
                // highlight.js gives C the same built-ins (vector, string, cout…),
                // so without a C++-only construct pure relevance decides.
                var cRel = relevance(hljs, sample, "c");
                var cppRel = relevance(hljs, sample, "cpp");
                if (cRel >= cppRel) {
                    return result("c", "evidence", cRel, top.lang);
                }
            }
            return result(top.lang, "score", top.score, second ? second.lang : "");
        }
        // Low confidence: prose becomes plaintext, real code fragments stay as they are.
        if (looksLikeProse(trimmed)) {
            return result("plaintext", "prose");
        }
        return result("", "uncertain", top ? top.score : 0, top ? top.lang : "");
    }

    function looksLikeProse(text) {
        if (/[;{}]/.test(text) || text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|\/\*[^\n]*$/g, "").trim() === "") {
            return false;
        }
        var cjk = (text.match(/[一-鿿]/g) || []).length;
        var codePunct = (text.match(/[;{}()=<>\[\]]/g) || []).length;
        if (cjk >= 2 && codePunct < 2) {
            return true;
        }
        if (/^\d+$/.test(trim(text))) {
            return true;
        }
        // Two or more lines of natural-language sentences are plain text.
        var sentences = 0;
        var words = 0;
        var lns = text.split("\n");
        for (var i = 0; i < lns.length; i++) {
            var l = lns[i].trim();
            if (!l) {
                continue;
            }
            var ws = l.split(/\s+/).filter(function (w) { return /[A-Za-z]{2,}/.test(w); });
            words += ws.length;
            if (/[.!?]$/.test(l) && ws.length >= 6) {
                sentences++;
            }
        }
        if (sentences >= 1 && words >= 12 && codePunct < 3) {
            return true;
        }
        if (/^[A-Z][a-z]+(?: [a-z]+)+[.!?]?$/.test(trim(text))) {
            return true;
        }
        if (/^(?:The|A|An|It|This|That|There|We|You|They)\b.*[a-z]{3,}/.test(trim(text)) && codePunct === 0 && !/\w+\(/.test(text)) {
            return true;
        }
        // a few lines of plain capitalized words ("Hello\nWorld")
        if (codePunct === 0 && cjk === 0 && lns.length <= 4 && lns.every(function (l) { return /^\s*(?:[A-Z][a-z]{1,}[.!?]?\s*)+$/.test(l) || l.trim() === ""; })) {
            return true;
        }
        return false;
    }

    /**
     * Language for one code block DOM string in auto mode.
     * Returns "" when the block must be left untouched:
     *   - the DOM is not a parseable code block (the engine reports it as a failure)
     *   - the block is saved as a render node, or already uses a render language
     *     (mermaid, echarts, …): that is a rendering choice, not a syntax guess
     *   - the detector could not tell (low confidence)
     * Otherwise the detected language ("plaintext" included).
     */
    function targetForDOM(dom, hljs) {
        var parsed = core.parseCodeBlockDOM(dom);
        if (!parsed.ok) {
            return "";
        }
        if (parsed.render || core.isRenderLanguage(parsed.lang)) {
            // keeping the current language makes the engine skip the block
            return core.isValidLanguage(parsed.lang) ? parsed.lang : "";
        }
        var guess = detect(parsed.code, hljs);
        if (!guess || !guess.lang || !core.isValidLanguage(guess.lang)) {
            return "";
        }
        return guess.lang;
    }

    return {
        MIN_SCORE: MIN_SCORE,
        MAX_SAMPLE: MAX_SAMPLE,
        detect: detect,
        targetForDOM: targetForDOM,
        cEvidence: cEvidence,
        byRules: byRules
    };
});

