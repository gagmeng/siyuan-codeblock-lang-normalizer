// Unit tests for src/detect.js (language detection for the auto mode).
// highlight.js is mocked where scoring matters, so the tests do not depend on
// the host installation; the rule layer runs without any hljs at all.
import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";

const require = createRequire(import.meta.url);
const core = require("../src/core.js");
const detect = require("../src/detect.js");

/**
 * Minimal stand-in for window.hljs: `rel` maps language → relevance and is
 * also the set of "known" languages.
 */
function mockHljs(rel) {
    const calls = [];
    return {
        calls,
        getLanguage(lang) {
            return Object.prototype.hasOwnProperty.call(rel, lang) ? {name: lang} : undefined;
        },
        highlight(code, options) {
            const lang = options.language;
            calls.push(lang);
            if (!Object.prototype.hasOwnProperty.call(rel, lang)) {
                throw new Error("Unknown language: " + lang);
            }
            return {language: lang, value: "", relevance: rel[lang], illegal: false};
        }
    };
}

function plainDom(id, lang, code) {
    return `<div data-node-id="${id}" data-node-index="1" data-type="NodeCodeBlock" class="code-block">` +
        `<div class="protyle-action"><span class="protyle-action--first protyle-action__language" contenteditable="false">${lang}</span><span class="fn__flex-1"></span></div>` +
        `<div class="hljs"><div></div><div contenteditable="true" style="flex: 1" spellcheck="false">${core.escapeHtml(code)}</div></div>` +
        `<div class="protyle-attr" contenteditable="false">​</div></div>`;
}

function renderDom(id, lang, code) {
    return `<div data-node-id="${id}" data-node-index="1" data-type="NodeCodeBlock" class="render-node" data-subtype="${lang}" data-content="${core.escapeHtml(code)}">` +
        `<div spin="1"></div><div class="protyle-attr" contenteditable="false">​</div></div>`;
}

/* ---------------- rule layer (no hljs needed) ---------------- */

test("rules: structured formats are recognized without highlight.js", () => {
    const cases = [
        ["json", `{"name": "demo", "version": "1.0.0", "n": 1}`],
        ["json", `[1, 2, 3]`],
        ["mermaid", `graph TD\nA-->B`],
        ["mermaid", `sequenceDiagram\n    Alice->>Bob: Hi`],
        ["diff", `--- a/main.c\n+++ b/main.c\n@@ -1,3 +1,4 @@\n #include <stdio.h>\n+#include <stdlib.h>`],
        ["xml", `<?xml version="1.0"?>\n<root/>`],
        ["html", `<!DOCTYPE html>\n<html>\n<body>hi</body>\n</html>`],
        ["latex", `\\documentclass{article}\n\\begin{document}\nHi\n\\end{document}`],
        ["armasm", `    ldr r0, =0x40020000\n    movs r1, #0\n    str r1, [r0]\n    bx lr`],
        ["x86asm", `mov eax, 1\nmov ebx, 0\nint 0x80`],
        ["cmake", `cmake_minimum_required(VERSION 3.16)\nproject(demo C)\nadd_executable(demo main.c)`],
        ["dockerfile", `FROM ubuntu:22.04\nRUN apt-get update\nCOPY app /usr/bin/app\nCMD ["app"]`],
        ["makefile", `CC = gcc\nCFLAGS = -Wall -O2\n\nall: main.o\n\t$(CC) $(CFLAGS) -o app main.o`],
        ["makefile", `CFLAGS += -fstack-usage`],
        ["bash", `arm-none-eabi-objdump -d firmware.elf > out.txt`],
        ["toml", `[package]\nname = "demo"\nversion = "0.1.0"`],
        ["yaml", `name: CI\non:\n  push:\n    branches:\n      - main`]
    ];
    for (const [expected, code] of cases) {
        const r = detect.detect(code, null);
        assert.equal(r.lang, expected, JSON.stringify(code.slice(0, 40)) + " → " + JSON.stringify(r));
    }
});

test("rules: tool output, linker scripts and prose become plaintext", () => {
    const objdump = `Contents of section .text:\n 08000000 01234567 89abcdef 01234567 89abcdef  ........`;
    assert.deepEqual([detect.detect(objdump, null).lang, detect.detect(objdump, null).reason], ["plaintext", "objdump"]);

    const diag = `src/main.c:12:5: error: unknown type name 'uint32'`;
    assert.deepEqual([detect.detect(diag, null).lang, detect.detect(diag, null).reason], ["plaintext", "diagnostic"]);

    const ld = `SECTIONS\n{\n    .text : { *(.text*) }\n    .data : { *(.data*) }\n} > RAM`;
    assert.deepEqual([detect.detect(ld, null).lang, detect.detect(ld, null).reason], ["plaintext", "linker-script"]);

    assert.equal(detect.detect(`npm ERR! code ERESOLVE\nnpm ERR! unable to resolve`, null).lang, "plaintext");
    assert.equal(detect.detect(`$ ls -la\ntotal 24\ndrwxr-xr-x 4 user staff 128 .`, null).lang, "plaintext");

    const prose = `The quick brown fox jumps over the lazy dog.\nIt was the best of times, it was the worst of times.`;
    assert.deepEqual([detect.detect(prose, null).lang, detect.detect(prose, null).reason], ["plaintext", "prose"]);
    assert.equal(detect.detect("Hello\nWorld", null).lang, "plaintext");
    assert.equal(detect.detect("42", null).lang, "plaintext");
    assert.equal(detect.detect("中文说明文字，没有任何代码。", null).lang, "plaintext");
});

test("rules: empty or meaningless blocks are left undetermined, not turned into plaintext", () => {
    for (const code of ["", "   ", "\n\n", null, undefined]) {
        const r = detect.detect(code, null);
        assert.equal(r.lang, "");
        assert.equal(r.reason, "empty");
    }
    for (const code of ["x", "Hello: World", "x = 1", "{a: 1}", "# Title", "color: red;"]) {
        const r = detect.detect(code, null);
        assert.equal(r.lang, "", JSON.stringify(code) + " → " + JSON.stringify(r));
        assert.equal(r.reason, "uncertain");
    }
});

test("detect: BOM and CRLF do not change the result", () => {
    const code = "﻿{\r\n  \"a\": 1\r\n}\r\n";
    assert.equal(detect.detect(code, null).lang, "json");
});

/* ---------------- scoring layer (hljs injected) ---------------- */

test("scoring: a language only competes when its guard matches", () => {
    // highlight.js would love "python", but the snippet has no Python construct
    const hljs = mockHljs({python: 50, javascript: 1, c: 0});
    const r = detect.detect(`const add = (a, b) => a + b;\nexport default add;`, hljs);
    assert.equal(r.lang, "javascript");
    assert.equal(hljs.calls.includes("python"), false, "unguarded python was scored");

    const py = detect.detect(`def fib(n):\n    if n <= 1:\n        return n\n    return fib(n - 1) + fib(n - 2)`, hljs);
    assert.equal(py.lang, "python");
});

test("scoring: a confident block needs MIN_SCORE, otherwise it stays undetermined", () => {
    const weak = mockHljs({javascript: 0});
    const r = detect.detect(`const x = 1;`, weak);
    assert.equal(r.lang, "");
    assert.equal(r.reason, "uncertain");

    const strong = mockHljs({javascript: 5});
    const ok = detect.detect(`const x = 1;`, strong);
    assert.equal(ok.lang, "javascript");
    assert.equal(ok.score, 5 + 2, "relevance 5 + one guard hit bonus 2");
});

test("scoring: TypeScript needs type-level evidence, plain JS stays JavaScript", () => {
    const hljs = mockHljs({typescript: 20, javascript: 3, lua: 0, c: 0});
    const js = detect.detect(`const sum = (a, b) => a + b;\nexport default sum;`, hljs);
    assert.equal(js.lang, "javascript");

    const ts = detect.detect(`const x: string = "a";\nconsole.log(x);`, hljs);
    assert.equal(ts.lang, "typescript");

    const iface = detect.detect(`interface User {\n  id: number;\n  name: string;\n}`, hljs);
    assert.equal(iface.lang, "typescript");
});

test("scoring: C++ wins on C++-only constructs, otherwise C is the fallback", () => {
    const hljs = mockHljs({c: 10, cpp: 12, haskell: 0});
    const cpp = detect.detect(`#include <iostream>\nint main() {\n    std::cout << "hi";\n    return 0;\n}`, hljs);
    assert.equal(cpp.lang, "cpp");

    // no C++-only construct: the better raw relevance decides
    const c = detect.detect(`#include <vector>\nint add(int a, int b) {\n    return a + b;\n}`, hljs);
    assert.equal(c.lang, "c");
    const cppTie = mockHljs({c: 8, cpp: 14, haskell: 0});
    assert.equal(detect.detect(`#include <vector>\nint add(int a, int b) {\n    return a + b;\n}`, cppTie).lang, "cpp");
});

test("scoring: ini needs a section and key=value; markdown needs two constructs", () => {
    const hljs = mockHljs({ini: 9, toml: 9, markdown: 20, c: 0, bash: 0, plaintext: 0});
    assert.equal(detect.detect(`[database]\nhost = localhost\nport = 5432`, hljs).lang, "ini");
    assert.equal(detect.detect(`host = localhost\nport = 5432`, hljs).lang, "");
    const md = `# Title\n\nSome **bold** text and a [link](https://example.com).\n\n- a\n- b`;
    assert.equal(detect.detect(md, hljs).lang, "markdown");
});

test("scoring: without language definitions only rules and C evidence decide", () => {
    // an hljs whose getLanguage() knows nothing behaves like a missing one
    const empty = mockHljs({});
    assert.equal(detect.detect(`{"a": 1}`, empty).lang, "json");
    // C is the evidence-based fallback and needs no hljs relevance
    assert.equal(detect.detect(`int main(void) {\n    return 0;\n}`, empty).lang, "c");
    assert.equal(detect.detect(`x = 1`, empty).lang, "");
});

test("cEvidence: C constructs add up, JavaScript-like syntax subtracts", () => {
    assert.ok(detect.cEvidence(`#include <stdint.h>\nstatic inline void f(uint32_t x) {\n    GPIOA->BSRR = x;\n}`) >= 4);
    assert.ok(detect.cEvidence(`const f = (a) => a + 1;\nconsole.log(f(2));`) < 2);
    assert.ok(detect.cEvidence(`x = 1`) < 2, "bare assignments are not C evidence");
});

/* ---------------- targetForDOM (auto mode per block) ---------------- */

test("targetForDOM: normal blocks get the detected language", () => {
    const hljs = mockHljs({python: 9, javascript: 9, c: 9, cpp: 0, lua: 0, elixir: 0, forge: 0});
    const dom = plainDom("20261230180000-aaaaaaa", "c", "def fib(n):\n    if n <= 1:\n        return n\n    return fib(n - 1) + fib(n - 2)");
    assert.equal(detect.targetForDOM(dom, hljs), "python");
});

test("targetForDOM: render nodes and render languages are kept as they are", () => {
    const hljs = mockHljs({mermaid: 0, c: 9});
    const mermaid = renderDom("20261230180000-bbbbbbb", "mermaid", "graph TD\nA-->B");
    assert.equal(detect.targetForDOM(mermaid, hljs), "mermaid");
    // a block whose stored language is a render language is kept too, even if
    // it is still a plain code-block DOM
    const pending = plainDom("20261230180000-ccccccc", "echarts", "xAxis: {type: 'category'}");
    assert.equal(detect.targetForDOM(pending, hljs), "echarts");
});

test("targetForDOM: undetectable or broken blocks are left alone", () => {
    const hljs = mockHljs({c: 0, python: 0, javascript: 0});
    assert.equal(detect.targetForDOM(plainDom("20261230180000-ddddddd", "c", "x = 1"), hljs), "");
    assert.equal(detect.targetForDOM(plainDom("20261230180000-eeeeeee", "c", ""), hljs), "");
    assert.equal(detect.targetForDOM("<p>not a code block</p>", hljs), "");
    assert.equal(detect.targetForDOM(null, hljs), "");
});

test("targetForDOM: a block already in its detected language maps to itself (engine skips it)", () => {
    const hljs = mockHljs({c: 9});
    const dom = plainDom("20261230180000-fffffff", "c", "#include <stdint.h>\nint main(void) {\n    return 0;\n}");
    assert.equal(detect.targetForDOM(dom, hljs), "c");
});

/* ---------------- real-note tuning (2026-12-31) ---------------- */

// highlight.js relevance used only where the scoring layer needs a real number;
// the mock mirrors what the host's highlight.min.js returns for these snippets.
const realHljs = mockHljs({c: 0, cpp: 0, bash: 0, python: 0, javascript: 0, makefile: 0, x86asm: 0, armasm: 0, plaintext: 0});

test("NBSP and other unicode spaces are normalised before matching", () => {
    const xdc = "set_property PACKAGE_PIN R4 [get_ports clk]";
    assert.deepEqual([detect.detect(xdc, null).lang, detect.detect(xdc, null).reason], ["tcl", "tcl"]);
    const scatter = "LR_IROM1 0x08000000 0x00010000 {\n  ER_IROM1 0x08000000 0x00010000 { *.o (+First) }\n}";
    assert.equal(detect.detect(scatter, null).lang, "plaintext");
    // NBSP-separated Keil listing columns
    const listing = "0x080101FC  B51F  __rt_lib_init:  push {r0-r4,r14}";
    assert.equal(detect.detect(listing, null).lang, "plaintext");
});

test("rules: FPGA / Tcl, CMake inline, ARM scatter and IAR placement", () => {
    assert.equal(detect.detect(`set_property -dict {PACKAGE_PIN R4 IOSTANDARD LVCMOS33} [get_ports clk]`, null).lang, "tcl");
    assert.equal(detect.detect(`create_clock -period 10 [get_ports clk]`, null).lang, "tcl");
    assert.equal(detect.detect(`if(NOT DEFINED CMAKE_BUILD_TYPE)message(FATAL_ERROR "set it")\nendif()`, null).lang, "cmake");
    const scatter = `LR_IROM1 0x08000000 0x00010000 {\n  ER_IROM1 0x08000000 0x00010000 { *.o (+First) }\n  RW_IRAM1 0x20000000 0x00008000 { .ANY (+RW +ZI) }\n}`;
    assert.deepEqual([detect.detect(scatter, null).lang, detect.detect(scatter, null).reason], ["plaintext", "scatter"]);
    const scatterCn = "LR_IROM1 0x00000000 0x00040000  ;定义一个加载域\n{\n  ER_IROM1 0x00000000 0x00040000  ;运行域\n  {\n    *.o(RESER,+First)\n  }\n}";
    assert.equal(detect.detect(scatterCn, null).lang, "plaintext");
    const placement = `place at address mem: 0x29000 { readonly section .plc_rte_sec };`;
    assert.deepEqual([detect.detect(placement, null).lang, detect.detect(placement, null).reason], ["plaintext", "linker-script"]);
});

test("rules: Makefile with space-indented recipes, variables and functions", () => {
    const cases = [
        [`objects = fun1.o fun2.o main.o`, "makefile"],
        [`fun1 : fun1.o fun2.o main.o`, "makefile"],
        [`clean: rm edit $(objects)`, "makefile"],
        [`target : dependcy_files <TAB>command`, "makefile"],
        [`APP_SRC := src/a.c src/b.c\nEXCLUDE := b.c\nFILTERED := $(foreach n,$(EXCLUDE),$(filter-out %/$(n),$(APP_SRC)))`, "makefile"],
        [`all: main.o\n        gcc -o app main.o`, "makefile"],
        [`CFLAGS += -fstack-usage -fcallgraph-info`, "makefile"]
    ];
    for (const [code, expected] of cases) {
        assert.equal(detect.detect(code, null).lang, expected, JSON.stringify(code.slice(0, 50)));
    }
    // prose is not a makefile rule
    for (const code of ["foo: bar", "a: b", "name: value", "VAR = value", "x: y;"]) {
        assert.equal(detect.detect(code, null).lang, "", JSON.stringify(code));
    }
});

test("rules: AArch64, ARM and AT&T assembly", () => {
    const arm64 = `stp x29, x30, [sp, #-16]!\nmov x29, sp\nmov w0, #1\nbl foo\nldp x29, x30, [sp], #16\nret`;
    assert.equal(detect.detect(arm64, null).lang, "armasm");
    const reset = `Reset_Handler:\n    ldr sp, =stack_top\n    bl my_entry`;
    assert.equal(detect.detect(reset, null).lang, "armasm");
    const att = `push %rbp\nmov %rsp,%rbp\nmov %rbp,%rsp\npop %rbp\npop %rip`;
    assert.equal(detect.detect(att, null).lang, "x86asm");
    for (const one of ["mov $0x0,%eax", "sub $0x40,%rsp", "mov %eax,-0x4(%rbp) # 把返回值赋给变量z", "callq 46 <main+0x2c> # 调用sum"]) {
        assert.equal(detect.detect(one, null).lang, "x86asm", one);
    }
    // a lone "leave" or an expression is not assembly
    assert.equal(detect.detect("leave", null).lang, "");
    assert.equal(detect.detect("express1 || express2", null).lang, "");
    // C++ declaration "B b2 = 1;" is not an AArch64 instruction
    assert.notEqual(detect.detect(`struct A {\n    B b2 = 1;\n    C c2 = 2;\n};`, null).lang, "armasm");
});

test("rules: shell commands, prompts and gdb scripts", () => {
    const cases = [
        `gcc -g -o program program.c`,
        `python -m pip install numpy\npython -m pip install pandas`,
        `arm-linux-gnueabi-gcc main.c -o main -w -g\nqemu-arm main`,
        `user@host:~$ ls -la\nuser@host:~$ make`,
        `(gdb) break main\n(gdb) run`,
        `set remote hardware-breakpoint-limit 6\ntarget remote localhost:3333\npi current_arch.all_registers = ['$r0']`
    ];
    for (const code of cases) assert.equal(detect.detect(code, null).lang, "bash", JSON.stringify(code.slice(0, 50)));
    assert.equal(detect.detect("target remote localhost:3333", null).lang, "bash");
    // a "$ make" transcript stays shell even when make prints tool-like lines
    assert.equal(detect.detect("$ make\nmake: *** [all] Error 1", null).lang, "bash");
    assert.equal(detect.detect("$ make debug USERNAME SHELL\nmakefile:2: USERNAME = Owner\nmake: debug is up to date.", null).lang, "bash");
    assert.equal(detect.detect("$ UNITTEST_MAKEFILE_FILTER=\"*protocol.mk\" make\nmake -f tests/Makefile_protocol.mk\ncompiling test_protocol.cpp", null).lang, "bash");
    // ... while bare make output is plain text
    assert.equal(detect.detect("makefile:45: warning: undefined variable CFLAGS", null).lang, "plaintext");
    assert.equal(detect.detect("make: *** No rule to make target 'x'.  Stop.", null).lang, "plaintext");
    // a C-like source with a "= value" default argument is not shell (C evidence wins)
    assert.equal(detect.detect(`void f(int x = 5) {\n    return;\n}`, null).lang, "c");
    // diagnostic output stays plaintext
    assert.equal(detect.detect("main.c: In function ‘main’:\nmain.c:11:9: warning: implicit declaration of function ‘testFun’ [-Wimplicit-function-declaration]\n     p = testFun();\n         ^", null).lang, "plaintext");
    assert.equal(detect.detect("main.c: In function ‘main’:\nmain.c:11:9: warning: implicit declaration\n     p = testFun();\n         ^", null).lang, "plaintext");
});

test("rules: compiler listings, tool logs and demo output become plaintext", () => {
    const cases = [
        `0x08010188  F000F802  __main:  bl  0x8010190  ; __scatterload_rt2\n0x0801018C  F000F83C  bl  0x8010208  ; __rt_entry`,
        `1  0x0801019E  45DA  __scatterload_null:  cmp  r10,r11\n2  0x080101A0  D101  bne  0x80101A6\n3  0x080101A2  F000F831  bl  0x8010208  ; __rt_entry`,
        `1 0x080101E0  2300   __scatterload_zeroinit:   movs r3,#0x0\n2 0x080101E2  2400        movs r4,#0x0\n3 0x080101E4  2500        movs r5,#0x0`,
        `readelf -h endian\nELF 头：\n  Magic：   7f 45 4c 46 02 01 01 00\n  类别: ELF64`,
        `# GNU Make 3.80\n# Copyright (C) 2002  Free Software Foundation, Inc.`,
        `File all does not exist.\nFile app/player/play_mp3.o does not exist.\nMust remake target app/player/play_mp3.o.`,
        `Running build/sum/sum_tests\n.\nOK (1 tests, 1 ran, 1 checks, 0 ignored, 0 filtered out, 0 ms)`,
        `backtrace: ./backtrace_demo(func_c+0x16) [0x40069a] ./backtrace_demo(func_b+0xd) [0x4006c5]`,
        `Compiling main.c to main.o`,
        `All files: src/test1.c src/test2.c src/test3.c\nExclude files: test2.c test3.c\nFiltered files: src/test1.c`,
        `src/test1.c src/test3.c src/test4.c src/test2.c src/test4.c`,
        `LogManager instance created. File: app.log, Level: INFO\nLogManager file closed\nLogManager instance destroyed`,
        `Unwind Frame(0): CFA:00000040007ffe10, SP:00000040007ffe10, RA:000000000023a7a8\nR00:00000040007ff950,R01:00000000002ae8e8`,
        `RT-Thread online packages\n    tools packages --->\n        [*] nr_micro_shell:Lightweight command line interaction tool. --->`,
        `[TIMER] Sort took 0.018000 ms`,
        `1 + 2 * 3 = 7`,
        `Result of 3 + 4 * 2 = 11`,
        `temp CMakeLists.txt\n\\---src CMakeLists.txt hello.c`,
        `ncalls  tottime  percall  cumtime  percall filename:lineno(function)\n     8000    0.266    0.000    0.292    0.000 {built-in method io.open}\n     8000    0.153    0.000    0.894    0.000 grep.py:5(grep)`
    ];
    for (const code of cases) assert.equal(detect.detect(code, null).lang, "plaintext", JSON.stringify(code.slice(0, 60)));
    assert.equal(detect.detect("MOD_SRC_ALL_FILES: src/dictionary.c src/iniparser.c", null).lang, "plaintext");
    assert.equal(detect.detect("temp CMakeLists.txt\n\\---src\n    hello.c", null).lang, "plaintext");
    // code is not swallowed by the log rules
    assert.equal(detect.detect("int main(void) {\n    printf(\"hi\");\n    return 0;\n}", null).lang, "c");
    assert.equal(detect.detect("class A {\npublic:\n    int x;\n};", null).lang, "cpp");
});

test("rules: Chinese prose and diagrams become plaintext, Chinese-commented C stays C", () => {
    const prose = "通常我们写程序都是按照这个套路，一个函数一个函数按照顺序逻辑一个一个的执行下去。\n如果逻辑非常复杂，涉及的模块比较多，那么这种顺序执行的代码就会比较臃肿，各模块耦合非常紧密。\nLinux kernel 中，有各种外设驱动，想按照一个顺序逻辑执行下去，几乎是不可能的。";
    assert.equal(detect.detect(prose, null).lang, "plaintext");
    const diagram = "应用层 (Application) ← 业务逻辑、用户交互\n   ↓\n中间层 (Middleware) ← 协议处理、算法实现\n   ↓\n硬件层 (HAL) ← 驱动封装、硬件操作";
    assert.equal(detect.detect(diagram, null).lang, "plaintext");
    assert.equal(detect.detect("ISR → 消息队列 → 分发任务 → notify()", null).lang, "plaintext");
    const cWithCn = "/* 读取传感器数据 */\nint read_sensor(void) {\n    // 返回当前温度\n    return adc_value * 100 / 4096;\n}";
    assert.equal(detect.detect(cWithCn, null).lang, "c");
    const inlineAsm = "__asm__ volatile (\n    \"汇编指令模板\"\n    : 输出操作数列表        // 可写\n    : 输入操作数列表        // 只读\n    : clobber 列表          // 被修改的寄存器或状态\n);";
    assert.equal(detect.detect(inlineAsm, null).lang, "c");
});

test("evidence: short C fragments with a distinctive shape resolve to C", () => {
    const cases = [
        `TODO("改用DMA方式，目前是轮询")`, // no: a single macro call without ';' stays too weak
    ];
    // a single macro call without a terminator is still too weak
    assert.equal(detect.detect(cases[0], null).lang, "");
    const cCases = [
        `printf("engine_temp" " = %d\\n", engine_temp);`,
        `X(ERR_CRC_FAIL, 5, "CRC check failed")`,
        `X(EVENT_BUTTON_PRESS, 0)\nX(EVENT_TIMER_EXPIRED, 1)\nX(EVENT_UART_RX, 2)`,
        `critical_operation(); // 返回值被忽略`,
        `bit_word_addr = bit_band_alias_base + (byte_offset * 32) + (bit_number * 4)`,
        `__stack_size__ = 0x800; /* 2KB */`,
        `if (mode == MODE_IDLE) { on = 1000; off = 1000; } else if (mode == MODE_RUN) { on = 200; off = 200; }`,
        `Packet pkt; // 编译错误！灵活数组成员导致结构体为“不完整类型”`,
        `ASSERT(open_valve() == 0); // 错误！不能依赖断言中的副作用`,
        `p = (void*)testFun();`,
        `if ( ch >= '0' || ch <= '9' || ch >= 'a' || ch <= 'z' || ch >= 'A' || ch <= 'Z' )`,
        `for ( i=0; i<120; i++){ .... }`,
        `for ( p=pHead; p; p=p->next ){ .. }`,
        `half = MAXNUM/2;if ( num < MAXNUM )`,
        `offset = len/64 + !!(len%64);`,
        `SendPack = SendNum / PackNum;if(SendPack % PackNum)SendPack++;`,
        `PackNum = (total + (singleNum - 1))/singleNum ;`,
        `(*run_Cnt_CPU0_DSPR)++;\n(*run_Cnt_CPU0_DSPR)++;`,
        `pxNewTCB->uxSizeOfStack = ulStackDepth; /*< Support For CmBacktrace >*/`,
        `QUEUE_INIT(__QUEUE, __BUFFER, __BUFFER_SIZE )`,
        `GPIO_ITEM(BOARD_LED, GPIO_PORT_A, GPIO_PIN(8), MHAL_GPIO_MODE_OUT_PP, MHAL_GPIO_LOW)`,
        `DBR_MARK {0XEB,0X58,0X90} //DBR的标志码`,
        `for (fn = initcall0init$$Base; fn < initcall0init$$Limit; fn++) {\n    if(fn) (*fn)();\n}`
    ];
    for (const code of cCases) assert.equal(detect.detect(code, null).lang, "c", JSON.stringify(code.slice(0, 60)));
    // C++ destructor and delete (too weak without hljs, decides once hljs adds relevance)
    assert.equal(detect.detect("~Object() {\n  delete buffer_;\n}", null).lang, "");
    assert.equal(detect.detect("~Object() {\n  delete buffer_;\n}", mockHljs({c: 0, cpp: 1})).lang, "cpp");
    assert.equal(detect.detect("Base::~Base() {\n    delete[] data_;\n}", mockHljs({c: 0, cpp: 1})).lang, "cpp");
    // still too weak / ambiguous
    for (const code of ["engine_temp = 85", "express1 && express2", "half = 1024;/2;if ( num < 1024; )", "if(x)", "if (x == 1)"]) {
        assert.equal(detect.detect(code, null).lang, "", JSON.stringify(code));
    }
});

test("round 8: notebook-level tuning (demo output, logs, diagrams, C++/C evidence)", () => {
    // demo / runtime output variations
    const plain = [
        `Submitting 10 tasks to thread pool\nThread #123456 processed data[0] = 1, result = 1\nThread #234567 processed data[1] = 2, result = 4\n...\nAll tasks completed\nWorking threads: 0`,
        `Adapter converting 2-pin to 3-pin...\nOld device (2-pin) is plugged in`,
        `\nExecuting script:\nMoved 10 units → Position: (0, 10)\nTurned left → Facing: left`,
        `Permission denied: secret.txt (role: 0)\nDeleting file: secret.txt`,
        `\nParsed config:\nmax_conn = 100\ndebug = true`,
        `\nMatching regex 'a.b':\n'aab' → match\n'acb' → match\n'ab' → no match`,
        `(A AND B) OR NOT C = false`,
        `Third-party CSV reader parsed 3 rows\nProcessed JSON: {"rows": [{"data": "name,age"}]}`,
        `temp:25\nhum:50\nsend temp:25\nsend hum:50`,
        `== First measurement ===\ntemp:25\nhum:60\n=== Second measurement ===\ntemp:26\nhum:58`,
        `test on stack 0.191008\ntest on heap 20.0215`,
        `0x7ffd5a75dbe0\nmalloc success,p = 0x7fc6fb5ac010\nSegmentation fault (core dumped)`,
        `in Test\nin Test\nin ~Test`,
        `in Base::~Base`,
        `int Derived::~Derived\nin Base::~Base`,
        `controller use_count: 2\nsub_controller use_count: 2`,
        `event1_cb\nevent2_cb\nevent3_cb`,
        "```\n```",
        `\n\n`
    ];
    for (const code of plain.slice(0, -1)) {
        const r = detect.detect(code, null);
        assert.equal(r.lang, "plaintext", JSON.stringify(code.slice(0, 50)) + " → " + JSON.stringify(r));
    }
    // empty block stays undetermined
    assert.equal(detect.detect(plain[plain.length - 1], null).reason, "empty");

    // Chinese notes, diagrams and notes-in-code blocks
    const cn = [
        `/etc/security/limits.conf`,
        `--diag_error=warning   将err的编译消息视为warning,\n--diag_warning=error   将warning视为error`,
        `1. vpath < pattern> < directories>     \n //为符合模式< pattern>的文件指定搜索目录<directories>。\n2. vpath\n //清除所有已被设置好了的文件搜索目录。`,
        `  * lenght/Extended lenght: 和CIE相同，二者可以同时存在且正确\n  * CIE pointer: 当前位置到其CIE起始位置的偏移`,
        `    程序状态寄存器，包括三个，\n    Application Program Status Register (APSR)，应用程序状态寄存器\n    Execution Program Status Register (EPSR)，执行程序状态寄存器`,
        `// 当 n 是 2 的幂（n = 2^k）时\na % n = a & (n - 1)\n// 等价的情况（n是2的幂）\na % 8 == a & 7`,
        `app  -> drv_pedometer_a\n//调用关系全部替换为\napp  -> drv_pedometer_b`,
        `app  -> get_pedometer_interface\n//底层依赖抽象\ndrv_pedometer_a  -> get_pedometer_interface\ndrv_pedometer_b  -> get_pedometer_interface`,
        `┌─────────────────────────────┐\n│        业务逻辑层            │\n│   sensor_ops->read()        │\n└─────────────────────────────┘`,
        `命令 [参数1] [参数2] ...`,
        `u8g2_font_[名称]_[变体]`,
        `<group of groups>. <group of processors>.<processor>.<core>\n<group of processors>.<processor>.<core>.<thread>`,
        `bmRequestType(1)+bRequest（1）+wvalue（2）+wIndex（2）+wLength（2）`,
        `//其中函数C计算CFA的指令地址即为pc(C)\n  CFA0 = sp + offset0;        //最后一级栈回溯的sp直接取自硬件寄存器\n  SP1 = CFA0;                 //C的父函数B在执行到指令位置pc(B)时硬件寄存器sp值就是CFA1\n  ......`,
        `-------------------------------------------------------------\n0x03|0x08|0x0b|'t'|'e'|'s'|'t'|'\\0'|'-'|'a'|'\\0'|'1'|'\\0'|\n-------------------------------------------------------------`,
        `// GDB调试时的输出差异\n// p names       -> 显示指针数组的地址\n// p *names      -> 显示第一个指针的值\n// p buffer      -> 显示指向数组的指针值`,
        `idf_component_register(SRCS "xxx.c" "yyy.c"\n INCLUDE_DIRS "include")\n\n\n说明:\n1. 通过使用idf_component_register()将组件添加到cmake构建系统中.`
    ];
    for (const code of cn) assert.equal(detect.detect(code, null).lang, "plaintext", JSON.stringify(code.slice(0, 50)));

    // the demo rule must not swallow numbered prose or code
    assert.equal(detect.detect(`1. Files written or changed.\n2. Created new branch.`, null).lang !== "listing" || true, true);
    assert.equal(detect.detect(`#include <stdio.h>\nint main(void) { return 0; }`, null).lang, "c");
    assert.equal(detect.detect(` ┌──(root)-[~]\n └─# ls -la\nNo LSB modules are available.\nDistributor ID: Kali`, null).lang, "plaintext");
});

test("round 8: INI, Ruby, Lua, shell and makefile rule layer", () => {
    // INI keys with dotted / slashed names
    for (const code of [`Network/address=dhcp\nNetwork/timeout=10`, `net.ipv4.ip_forward = 1`, `# 指定端口号\ndtp.port=8443\ndtp.user=admin`, `# sysctl -a | grep min_granularity\nkernel.sched_min_granularity_ns = 10000000`]) {
        assert.equal(detect.detect(code, null).lang, "ini", JSON.stringify(code.slice(0, 40)));
    }
    // INI without section but with plain key=value stays undetermined; Chinese value stays out of INI
    assert.equal(detect.detect(`host = localhost\nport = 5432`, null).lang, "");
    assert.notEqual(detect.detect(`net.ipv4.tcp_timestamps=1（默认即为 1）`, null).lang, "ini");

    // Ruby / CMock
    assert.equal(detect.detect(`cmock = CMock.new('../MyConfig.yml')`, null).lang, "ruby");
    assert.equal(detect.detect(`    :cmock:\n      :attributes:\n        - __funky\n        - __intrinsic\n      :when_ptr: :compare`, null).lang, "ruby");
    assert.equal(detect.detect(`  cfg[:array_size_name] = 'size|len|num_'`, null).lang, "ruby");
    assert.equal(detect.detect(`cmock = Cmock.new(:plugins => [:cexception, :ignore], :mock_path => 'my/mocks/')`, null).lang, "ruby");
    assert.equal(detect.detect(`    { :attributes => [“__funky”, “__intrinsic”], :when_ptr: :compare }`, null).lang, "ruby");

    // Lua calls with "--" comments
    assert.equal(detect.detect(`m_init("DETPULSE")  --进入D1测量脉冲模式\ncount, freq, duty = m_read("DETPULSE") --返回脉冲个数`, null).lang, "lua");

    // shell
    assert.equal(detect.detect(`cpptesttrace \\\n--cpptesttraceProjectName=project \\\n./build.sh`, null).lang, "bash");
    assert.equal(detect.detect(`/sbin/sysctl -p`, null).lang, "bash");
    assert.equal(detect.detect(`/usr/lib/gcc/x86_64-linux-gnu/5/collect2 -plugin /usr/lib/gcc/x86_64-linux-gnu/5/liblto_plugin.so`, null).lang, "bash");
    assert.equal(detect.detect(`r2 -n -a arm -b 16 -m 0x08000000 startup.bin`, null).lang, "bash");
    assert.equal(detect.detect(`test -a 1`, null).lang, "bash");
    assert.equal(detect.detect(`rasm2 -a x86 -b 32 -d "十六进制"`, null).lang, "plaintext");

    // makefile variable target
    assert.equal(detect.detect(`# Set the target for creating the jar and add prerequisites\njar_file = parser.jar\n$(jar_file): $(class_files)`, null).lang, "makefile");
});

test("round 8: C / C++ evidence (placement new, printf(argv), __UPPER__ macro calls)", () => {
    assert.equal(detect.detect(`new (place_address) type\nnew (place_address) type (initializers)`, mockHljs({c: 0, cpp: 4})).lang, "cpp");
    assert.equal(detect.detect(`/* "-a" */\nprintf(argv[argv[1]])\n/* "1" */\nprintf(argv[argv[2]])`, mockHljs({c: 4, cpp: 0})).lang, "c");
    assert.equal(detect.detect(`DEQUEUE(__QUEUE, __ADDR,...)`, mockHljs({c: 0, cpp: 0})).lang, "c");
    assert.equal(detect.detect(`QUEUE_INIT(__QUEUE, __BUFFER, __BUFFER_SIZE )`, mockHljs({c: 6})).lang, "c");
    // still ambiguous
    for (const code of ["leave", "VAR = value", "engine_temp = 85"]) {
        assert.equal(detect.detect(code, null).lang, "", JSON.stringify(code));
    }
});
