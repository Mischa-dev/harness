// Scripts whose answers must match Node's. A line of dashes ends each one.
return 1 + 2 * 3 - 4 / 2 % 3
---
return [0.1 + 0.2, 1 / 3, 1e21, 1e-7, 123456789012345680000, 0.000001, 5e-324, 1.7976931348623157e308, -0, 100, 1e16]
---
return [1/0, -1/0, 0/0].map(String)
---
return [7 % 3, -7 % 3, 7 % -3, 5.5 % 2, 1e20 % 7, 0.3 % 0.1]
---
return [2 ** 10, 2 ** 0.5, 2 ** -1, (-8) ** 3, 2 ** 3 ** 2]
---
return [5 & 3, 5 | 3, 5 ^ 3, ~5, 1 << 31, -1 >> 1, -1 >>> 0, 2 ** 40 | 0, 1 << 33]
---
return [0x1F, 0b101, 0o17, 1_000_000, .5, 5., 1e3, 2E-2]
---
let a = 5; a += 3; a -= 1; a *= 4; a /= 2; a %= 9; a **= 2; return a
---
let a = 12; a &= 10; a |= 5; a ^= 3; a <<= 2; a >>= 1; a >>>= 1; return a
---
let i = 5; const r = [i++, i, ++i, i--, --i, i]; return r
---
const o = { n: 1, l: [1, 2] }; const r = [o.n++, ++o.n, o.l[0]++, --o.l[1], o]; return r
---
let s = "5"; s++; let t = "5"; t += 1; let u = "7"; --u; return [s, t, u, typeof s]
---
return [1 < 2, 2 <= 2, "a" < "b", "B" < "a", "10" < "9", 10 < "9", null >= 0, undefined == null, undefined === null]
---
return [1 == "1", 1 === "1", 0 == "", null == 0, NaN == NaN, NaN !== NaN, true == 1, "true" == true, [1] == 1, "1,2" == [1, 2]]
---
return [!0, !1, !"", !"a", !null, !undefined, !NaN, ![], !{}]
---
return [1 && 2, 0 && 2, 1 || 2, 0 || 2, null ?? 3, 0 ?? 3, undefined ?? null ?? 4, "" || "x" && "y"]
---
return [typeof 1, typeof "a", typeof true, typeof undefined, typeof null, typeof {}, typeof [], typeof (() => 1), typeof Math.max]
---
return ["a" + 1, 1 + "a", 1 + 2 + "a", "a" + 1 + 2, "3" * "4", "10" / 2, "5" - 2, +"12", -"3", +"", +" 7 ", +"x"]
---
return [[] + [], [] + {}, [1, 2] + "", null + 1, undefined + 1, true + true, {} + "x"]
---
return 1 > 2 ? "a" : 2 > 1 ? "b" : "c"
---
const name = "Ada", n = 3; return `Hello ${name}, you have ${n} item${n === 1 ? "" : "s"}. ${`nested ${n + 1}`}`
---
return `line one
line two \${not} \`tick\` ${[1, 2]} ${null} ${undefined} ${{}}`
---
return ["\n\t\\\"\'", '\x41\u0042\u{43}\u{1F600}', "a\
b", "\0".length]
---
var a = 1; var a = 2; { let a = 3; } return a
---
let x = 1; { let x = 2; { let x = 3; x++; } x++; } return x
---
const { a, b: { c = 5, d }, ...rest } = { a: 1, b: { d: 2 }, e: 3, f: 4 }; return { a, c, d, rest }
---
const [a, , b = 9, ...c] = [1, 2, undefined, 4, 5]; return { a, b, c }
---
let a = 1, b = 2; [a, b] = [b, a]; return [a, b]
---
const l = [3, 1, 2]; [l[0], l[2]] = [l[2], l[0]]; return l
---
let a, b, r; ({ a, b: [b], ...r } = { a: 1, b: [2], c: 3 }); return [a, b, r]
---
const key = "k"; const { [key]: v, "x-y": w } = { k: 1, "x-y": 2 }; return [v, w]
---
function f(a, b = a + 1, ...c) { return [a, b, c] } return [f(1), f(1, 5), f(1, undefined, 3, 4)]
---
const f = ({ a, b = 2 } = {}, [c, d] = [3, 4]) => [a, b, c, d]; return [f(), f({ a: 1 }, [9])]
---
const f = x => ({ x }), g = (a, b) => a + b, h = () => { }, k = async x => x * 2; return [f(1), g(1, 2), h(), typeof h()]
---
return add(1, 2); function add(a, b) { return a + b }
---
const isEven = n => n === 0 ? true : isOdd(n - 1); const isOdd = n => n === 0 ? false : isEven(n - 1); return [isEven(10), isOdd(7)]
---
function fib(n) { return n < 2 ? n : fib(n - 1) + fib(n - 2) } return fib(15)
---
const counter = () => { let n = 0; return { up: () => ++n, get: () => n } }; const a = counter(), b = counter(); a.up(); a.up(); b.up(); return [a.get(), b.get()]
---
const fs = []; for (let i = 0; i < 3; i++) fs.push(() => i); return fs.map(f => f())
---
const fs = []; for (let i = 0; i < 3; i++) { fs.push(() => i); i += 0 } for (const x of [7, 8]) fs.push(() => x); return fs.map(f => f())
---
const fs = []; let i = 0; while (i < 3) { let j = i * 2; fs.push(() => j++); i++ } fs[0](); return fs.map(f => f())
---
const f = function g(n) { return n > 0 ? n + 1 : 0 }; return f(3)
---
const o = { x: 2, double() { return this.x * 2 }, later() { return [1, 2].map(n => n * this.x) } }; return [o.double(), o.later()]
---
const make = (f, ...a) => (...b) => f(...a, ...b); return make(Math.max, 1, 5)(3, 9, 2)
---
return ((a, b) => a * b)(3, 4)
---
return (function () { return [1, 2, 3].reduce((a, b) => a + b) })()
---
let s = 0; for (let i = 0, n = 5; i < n; i++, s += i); return s
---
let s = []; for (let i = 0; i < 10; i++) { if (i % 2) continue; if (i > 6) break; s.push(i) } return s
---
const out = []; outer: for (const a of [1, 2, 3]) { for (const b of [1, 2, 3]) { if (b === 2) continue outer; if (a === 3) break outer; out.push([a, b]) } } return out
---
let i = 0; do { i++ } while (i < 5); return i
---
const out = []; for (const k in { a: 1, b: 2 }) out.push(k); for (const i in ["x", "y"]) out.push(i, typeof i); return out
---
const o = {}; for (const c of "hello") o[c] = (o[c] || 0) + 1; return o
---
const out = []; for (const [k, v] of Object.entries({ a: 1, b: 2 })) out.push(k + v); return out
---
let x; for (x of [1, 2, 3]) { } return x
---
const l = [1, 2, 3]; for (const x of l) if (x < 3) l.push(x + 10); return l
---
const f = x => { switch (x) { case 1: return "one"; case "1": return "text"; case 2: case 3: return "few"; default: return "many" } }; return [f(1), f("1"), f(2), f(3), f(4)]
---
let r = ""; switch (2) { case 1: r += "1"; case 2: r += "2"; case 3: r += "3"; break; default: r += "d" } return r
---
let r = ""; switch (9) { default: r += "d"; case 1: r += "1" } return r
---
const out = []; for (const x of [1, 2, 3]) { switch (x) { case 2: continue; default: out.push(x) } } return out
---
try { null.x } catch (e) { return [e instanceof TypeError, e.name] }
---
try { throw new Error("boom") } catch (e) { return [e.message, String(e), e instanceof Error, e instanceof TypeError] }
---
try { throw { code: 5 } } catch ({ code }) { return code }
---
const out = []; const f = () => { try { out.push(1); return "r" } finally { out.push(2) } }; out.push(f()); return out
---
const out = []; for (const x of [1, 2, 3]) { try { if (x === 2) continue; if (x === 3) break; out.push(x) } finally { out.push("f" + x) } } return out
---
const out = []; try { try { throw 1 } finally { out.push("inner") } } catch (e) { out.push(e) } finally { out.push("outer") } return out
---
const out = []; try { try { throw 1 } catch (e) { throw e + 1 } finally { out.push("f") } } catch (e) { out.push(e) } return out
---
const f = () => { try { throw 1 } catch { return 2 } finally { return 3 } }; return f()
---
const deep = n => { if (n === 0) throw new RangeError("end"); return deep(n - 1) }; try { deep(50) } catch (e) { return e.name + e.message }
---
const f = () => { for (const x of [1, 2]) { try { return x } finally { } } }; return f()
---
const a = { b: { c: [1, { d: 2 }] } }; return [a?.b?.c?.[1]?.d, a?.x?.y.z.w, a.x?.[0], a.f?.(), a?.b.c.length, a.b?.["c"][0]]
---
const o = { n: null, z: 0 }; o.n ??= 5; o.z ??= 5; o.y ||= 7; o.z &&= 9; o["q"] ??= []; o.q.push(1); return o
---
let a = null, b = 1; a ??= 2; b &&= 3; b ||= 4; return [a, b]
---
const o = { a: 1, b: 2 }; delete o.a; return [o, "a" in o, "b" in o, o.hasOwnProperty("b"), Object.hasOwn(o, "a")]
---
const a = 1, b = 2; return { a, b, ["c" + a]: 3, "d e": 4, 5: 6, ...{ f: 7, a: 8 }, ...null }
---
const o = { b: 1, 2: "x", a: 2, 1: "y" }; o[0] = "z"; return [Object.keys(o), Object.values(o), JSON.stringify(o)]
---
const o = { x: { y: 1 } }; const p = { ...o, z: 2 }; p.x.y = 5; return [o, p]
---
return [[1, 2, 3].length, [..."héy"], [...[1, 2], ...[3]], [, 1].length]
---
const l = [1, 2, 3, 4, 5]; return [l.map(x => x * 2), l.filter(x => x % 2), l.reduce((a, b) => a + b, 10), l.find(x => x > 2), l.findIndex(x => x > 2), l.find(x => x > 9), l.findIndex(x => x > 9)]
---
const l = [1, 2, 3]; return [l.some(x => x > 2), l.every(x => x > 0), l.includes(2), l.indexOf(3), l.indexOf(9), [NaN].includes(NaN), [NaN].indexOf(NaN), l.lastIndexOf(1)]
---
const l = [1, 2, 3, 4, 5]; const r = l.splice(1, 2, "a", "b", "c"); return [l, r, l.splice(-1), l.splice(1), l]
---
const l = [1, 2, 3, 4]; return [l.slice(1), l.slice(1, 3), l.slice(-2), l.slice(0, -1), l.slice(3, 1), l.at(-1), l.at(9)]
---
const l = [3, 1, 2]; l.push(5, 6); const a = l.pop(), b = l.shift(); l.unshift(9, 8); return [l, a, b, l.reverse(), [].pop(), [].shift()]
---
return [[1, [2, [3, [4]]]].flat(), [1, [2, [3, [4]]]].flat(Infinity), [1, 2].flatMap(x => [x, [x * 2]]), [1].concat([2, 3], 4, [[5]])]
---
return [[1, 2, 3].join(), [1, null, undefined, "a"].join("-"), [].join("x"), [[1, 2], [3]].join(";"), [1, 2].toString()]
---
return [[3, 1, 10, 2].sort(), [3, 1, 10, 2].sort((a, b) => a - b), ["b", "a", "C"].sort(), [undefined, 3, 1].sort().length]
---
const l = [{ n: "a", v: 2 }, { n: "b", v: 1 }, { n: "c", v: 2 }, { n: "d", v: 1 }]; return l.sort((x, y) => x.v - y.v).map(x => x.n)
---
const l = Array.from({ length: 100 }, (_, i) => (i * 7919) % 101); return [l.sort((a, b) => a - b), l.toSorted((a, b) => b - a).slice(0, 3)]
---
return [[5, 1, 4].sort((a, b) => b > a ? 1 : -1), ["x10", "x9", "x1"].sort((a, b) => a.localeCompare(b)), [true, false].sort()]
---
return [Array.from("abc"), Array.from([1, 2], x => x * 2), Array.from({ length: 3 }, (_, i) => i), Array.from(new Set([1, 1, 2])), Array.of(7, 8), Array(3).length, new Array(2).fill(0), Array(1, 2)]
---
return [[...Array(3).keys()], [...["a", "b"].entries()], [1, 2, 3].fill(9, 1), Array.isArray([]), Array.isArray({})]
---
return [1, 2, 3].reduceRight((a, x, i) => a + x * i, "")
---
const seen = []; ["a", "b"].forEach((x, i, l) => seen.push([x, i, l.length])); return seen
---
return [[1, 2, 3, 4].findLast(x => x % 2), [1, 2, 3].findLastIndex(x => x === 9), [1, 2].with(0, 5), [1, 2, 3].toReversed(), [1, 2, 3].toSpliced(1, 1)]
---
const l = [1]; l[3] = 4; l.length = 5; return [l, l.length]
---
const grid = Array.from({ length: 3 }, () => Array(3).fill(0)); grid[1][2] = 5; return grid
---
const o = { a: 1, b: 2 }; return [Object.keys(o), Object.values(o), Object.entries(o), Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v * 2])), Object.assign({}, o, { c: 3 }, null)]
---
return [Object.keys("ab"), Object.keys([7, 8]), Object.entries(["x"]), Object.fromEntries(new Map([["a", 1]]))]
---
return ["Hello".length, "Hello"[1], "Hello"[9], "Hello".charAt(0), "Hello".charAt(9), "Hello".at(-1), "abc".charCodeAt(1), "abc".codePointAt(9)]
---
return ["hello world".indexOf("o"), "hello world".lastIndexOf("o"), "hello".indexOf("z"), "hello".indexOf("l", 3), "hello".includes("ell"), "hello".startsWith("he"), "hello".startsWith("l", 2), "hello".endsWith("lo"), "hello".endsWith("l", 4)]
---
return ["abcdef".slice(1, 3), "abcdef".slice(-2), "abcdef".slice(2, -1), "abcdef".substring(3, 1), "abcdef".substring(-5, 2), "abc".slice(5), "abc".slice(2, 1)]
---
return ["  a b ".trim(), "  a ".trimStart(), " a  ".trimEnd(), "aBc".toUpperCase(), "AbC".toLowerCase(), "ab".repeat(3), "x".repeat(0), "5".padStart(3, "0"), "5".padEnd(3), "5".padStart(6, "ab"), "abc".padStart(2)]
---
return ["a,b,,c".split(","), "abc".split(""), "abc".split(), "".split(","), "".split(""), "a-b-c".split("-", 2), "a, b".split(", ")]
---
return ["a.b.c".replace(".", "-"), "a.b.c".replaceAll(".", "-"), "abc".replace("b", x => x.toUpperCase()), "aa".replaceAll("a", (m, i) => i), "abc".replace("b", "[$&]"), "abc".replace("b", "$$"), "abc".replace("z", "y"), "ab".replaceAll("", "-")]
---
return ["a1b22c".replace(/\d+/g, "#"), "a1b22c".replace(/\d/, "#"), "John Smith".replace(/(\w+)\s(\w+)/, "$2, $1"), "a-b".replace(/(?<x>a)-(?<y>b)/, "$<y>-$<x>"), "abc".replace(/b/, m => m + m), "x1y2".replace(/([a-z])(\d)/g, (m, a, b) => b + a)]
---
return [/^\d{4}-\d{2}-\d{2}$/.test("2026-01-05"), /^\d{4}$/.test("20261"), /a|b/.test("xb"), /colou?r/i.test("COLOR"), /\bcat\b/.test("a cat sat"), /\bcat\b/.test("concat")]
---
const m = "2026-01-05T10:30".match(/(\d+)-(\d+)-(\d+)/); return [m[0], m[1], m[2], m[3], m.index, m.length]
---
return ["a1b2".match(/\d/g), "ab".match(/\d/g), "ab".match(/\d/), "key=val; k2=v2".match(/(\w+)=(\w+)/g)]
---
return [..."a=1,b=2".matchAll(/(\w)=(\d)/g)].map(m => [m[1], m[2], m.index])
---
const re = /(\w)(\d)/g; const out = []; let m; while ((m = re.exec("a1 b2 c3")) !== null) out.push(m[1] + m[2] + re.lastIndex); return out
---
return ["a1b2c3".split(/\d/), "a, b;c".split(/[,;]\s*/), "abc".split(/(b)/), "one  two".split(/\s+/), "x".search(/x/), "ax".search(/x/), "a".search(/z/)]
---
return "Name: Ada Lovelace <ada@example.com>".match(/^Name:\s*(?<name>[^<]+?)\s*<(?<mail>[^>]+)>$/).groups.mail
---
return ["aaa".match(/a*?/)[0], "aaa".match(/a+?/)[0], "aaa".match(/a{2}/)[0], "<b><i>".match(/<.+?>/)[0], "<b><i>".match(/<.+>/)[0], "abab".match(/(ab)\1/)[0], "price: $30".match(/(?<=\$)\d+/)[0], "foobar".match(/foo(?!baz)/)[0], "foobaz".match(/foo(?!baz)/)]
---
return ["a\nb".match(/^b$/m)[0], /a.b/.test("a\nb"), /a.b/s.test("a\nb"), "ab".replace(/$/, "!"), "abc".replace(/(?:)/g, "-"), /[^a-c]/.test("abc"), /[\d-]/.test("-"), /\u0041/.test("A"), /[\]]/.test("]")]
---
return ["(a) [b] {c}".replace(/[()[\]{}]/g, ""), "a/b".split(/\//), "x".replace(/x/, "$1"), "tel: 555-1234".replace(/\D/g, ""), "camelCaseText".replace(/([A-Z])/g, " $1").toLowerCase()]
---
return ["héllo wörld".length, "héllo".toUpperCase(), "日本語".slice(1), "😀a".length, "a😀b".indexOf("b"), [..."😀a"].length, "naïve".indexOf("v"), "é".charCodeAt(0), "😀".codePointAt(0), "日本".padStart(4, "*")]
---
return [(1.005).toFixed(2), (2.5).toFixed(0), (-1.5).toFixed(0), (1234.5678).toFixed(1), (0).toFixed(2), (1e21).toFixed(2), (0.000001).toFixed(7), (10.235).toFixed(2), (-0.0001).toFixed(2)]
---
return [(255).toString(16), (5).toString(2), (-255).toString(36), (123.456).toPrecision(4), (0.00001234).toPrecision(2), (1234567).toPrecision(2), (12).toString()]
---
return [(1234567.891).toLocaleString("en-US"), (999).toLocaleString(), (1234.5).toLocaleString("en-US", { minimumFractionDigits: 2 }), (-1234567).toLocaleString("en-US"), (0.5).toLocaleString("en-US", { maximumFractionDigits: 0 })]
---
return [parseInt("42px"), parseInt("0x1f"), parseInt("101", 2), parseInt(""), parseInt("-7.9"), parseInt(" 12"), parseFloat("3.14abc"), parseFloat(".5"), parseFloat("-1e3x"), parseFloat("x"), Number("12"), Number("1,2"), Number(null), Number(true), Number([5]), Number("0x10"), Number("1e3")]
---
return [Number.isInteger(5), Number.isInteger(5.5), Number.isInteger("5"), Number.isFinite(1 / 0), isNaN("x"), isNaN("5"), Number.isNaN("x"), isFinite("5"), Number.isSafeInteger(2 ** 53), Number.MAX_SAFE_INTEGER]
---
return [Math.max(1, 5, 3), Math.min(), Math.max(), Math.max(...[4, 9]), Math.round(2.5), Math.round(-2.5), Math.round(0.49999999999999994), Math.floor(-1.5), Math.ceil(1.2), Math.trunc(-1.7), Math.sign(-3), Math.abs(-4), Math.sqrt(16), Math.cbrt(27), Math.hypot(3, 4), Math.max(1, NaN)]
---
return [Math.PI, Math.E, Math.log(10), Math.log10(1000), Math.log2(8), Math.exp(1), Math.pow(2, 8), Math.sin(0), Math.cos(0), Math.atan2(1, 1)].map(x => Math.round(x * 1e12) / 1e12)
---
return [String(null), String(undefined), String(12.5), String([1, [2, 3]]), String({}), String(true), Boolean("false"), Boolean(0), Boolean([])]
---
return JSON.stringify({ a: [1, "x", null, undefined, true], b: undefined, c: { d: NaN }, e: () => 1, f: "q\"\n\u0001é" })
---
return [JSON.stringify({ a: [1, { b: 2 }], c: [], d: {} }, null, 2), JSON.stringify([1], null, "--"), JSON.stringify("x"), JSON.stringify(undefined), JSON.stringify(null)]
---
return JSON.parse('{"a":[1,2.5,"x\\n",null,true],"b":{"c":-1e3},"a2":"\\u00e9"}')
---
try { JSON.parse("{bad") } catch (e) { return e instanceof SyntaxError }
---
const s = new Set([1, 2, 2, "1", NaN, NaN]); s.add(3).add(1); s.delete(2); return [s.size, s.has("1"), s.has(2), s.has(NaN), [...s].length, Array.from(s).slice(0, 2)]
---
const m = new Map([["a", 1], [2, "b"]]); m.set("c", 3).set("a", 9); return [m.size, m.get("a"), m.get(2), m.get("2"), m.has("c"), [...m], [...m.keys()], [...m.values()], m.delete("a"), m.size]
---
const m = new Map(); const k = {}; m.set(k, 1); m.set({}, 2); const out = []; m.forEach((v, key) => out.push([v, key === k])); for (const [key, v] of m) out.push(v); return out
---
const groups = {}; for (const x of [{ t: "a", v: 1 }, { t: "b", v: 2 }, { t: "a", v: 3 }]) (groups[x.t] ||= []).push(x.v); return groups
---
return Object.groupBy([1, 2, 3, 4, 5], x => x % 2 ? "odd" : "even").odd
---
const by = {}; ["2026", "2024", "2026"].forEach(y => { by[y] = (by[y] ?? 0) + 1 }); return Object.entries(by)
---
const o = {}; for (let i = 0; i < 30; i++) o["k" + i] = i; delete o.k3; o.k3 = "again"; return [Object.keys(o).length, o.k29, o.k3, Object.keys(o).pop(), o.k99]
---
const events = [{ title: "Rehearsal A", end: "22:00", day: "Mon" }, { title: "Lunch", end: "13:00", day: "Tue" }, { title: "Rehearsal B", end: "20:00", day: "Wed" }]; const late = events.filter(e => e.title.includes("Rehearsal") && e.end > "21:00"); return { count: late.length, days: late.map(e => e.day) }
---
const d = new Date("2026-01-05T10:30:00Z"); return [d.toISOString(), d.getTime(), d.getUTCDay(), d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), JSON.stringify({ d })]
---
const a = new Date("2026-03-01"), b = new Date("2026-02-01"); return [(a - b) / 86400000, a > b, a.getTime() === +a, new Date(0).toISOString(), new Date("nope").getTime(), isNaN(new Date("x"))]
---
const d = new Date("2024-01-31T00:00:00Z"); d.setUTCMonth(1); const e = new Date("2024-12-31T23:59:59.999Z"); e.setUTCDate(e.getUTCDate() + 1); return [d.toISOString(), e.toISOString(), Date.UTC(2020, 1, 29), Date.parse("2020-02-29T12:00:00+02:00")]
---
const days = ["2026-01-05", "2026-01-12"].map(s => new Date(s)); const out = []; for (let d = days[0]; d <= days[1]; d = new Date(d.getTime() + 864e5)) out.push(d.toISOString().slice(0, 10)); return out
---
const c = structuredClone({ a: [1, { b: 2 }], d: new Date(5) }); return [c, c.a[1].b]
---
const l = await Promise.all([1, 2].map(async x => { const y = await x; return y * 2 })); return l
---
return await (async () => { const f = async function () { return 5 }; return await f() })()
---
const f = (...args) => args.length; return [f(), f(1, 2), f(...[1, 2], 3), f(...new Set([1, 1]), ..."ab")]
---
let log = []; const t = (x, v) => { log.push(x); return v }; t(1, true) || t(2, true); t(3, false) && t(4, true); t(5, null) ?? t(6, 1); return log
---
let i = 0; const o = {}; o[i++] = i++; o[i] = i; return o
---
const a = [1, 2, 3], b = a; b.push(4); return [a.length, a === b, [1] === [1], a == b]
---
let out = ""; for (let i = 0; i < 500; i++) out += i + ","; return [out.length, out.slice(-8)]
---
let a = "ab", b = a; a += "c"; b += "d"; const c = a + "e", d = a + "f"; return [a, b, c, d]
---
const x = 5
const y = 6
return x
+ y
---
const a = 1
;[1, 2].forEach(x => x)
const f = function () { return 1 }
return a
---
const a = [1, 2, 3]
  .map(x => x + 1)
  // a comment
  .filter(x => x > 2) /* and
  another */
return a
---
if (true) return "yes"
else return "no"
---
let r; if (false) r = 1; else if (0) r = 2; else { r = 3 } return r
---
return void 0 ?? "undefined"
---
let a = (1, 2, 3); return a
---
return [1, 2, 3].map((x) => { if (x === 2) return; return x })
---
const o = { if: 1, class: 2, new: 3, of: 4, get: 5, async: 6 }; return [o.if, o.class, o.new, o.of, o.get, o.async, o]
---
let of = 1, get = 2, async = 3, set = 4, let_ = 5; return of + get + async + set + let_
---
const o = { a: { b: [10, 20] } }; o.a.b[1] += 5; o.a["c"] = o.a.b.length; o["a"].b[0]--; return o
---
const f = (a, b) => { a.x = 1; b = { y: 2 } }; const p = {}, q = {}; f(p, q); return [p, q]
---
const pipe = (...fs) => x => fs.reduce((v, f) => f(v), x); return pipe(x => x + 1, x => x * 2)(3)
---
const memo = {}; const fact = n => n <= 1 ? 1 : memo[n] ?? (memo[n] = n * fact(n - 1)); return [fact(10), fact(20), Object.keys(memo).length]
---
const flatten = (o, p = "") => Object.entries(o).reduce((a, [k, v]) => typeof v === "object" && v !== null ? { ...a, ...flatten(v, p + k + ".") } : { ...a, [p + k]: v }, {}); return flatten({ a: 1, b: { c: 2, d: { e: 3 } } })
---
const text = "the quick brown the lazy dog the end"; const n = text.split(" ").reduce((m, w) => { m[w] = (m[w] || 0) + 1; return m }, {}); return Object.entries(n).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
---
const primes = []; for (let i = 2; primes.length < 10; i++) if (primes.every(p => i % p)) primes.push(i); return primes
---
const unique = [...new Set(["b", "a", "b"])].sort(); const chunk = (l, n) => l.length ? [l.slice(0, n), ...chunk(l.slice(n), n)] : []; return [unique, chunk([1, 2, 3, 4, 5], 2)]
---
const rows = [{ a: 1, b: "x,y" }, { a: 2, b: 'q"' }]; return [Object.keys(rows[0]).join(","), ...rows.map(r => Object.values(r).map(v => /[",]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : v).join(","))].join("\n")
---
const total = [{ p: 9.99, q: 3 }, { p: 0.1, q: 7 }].reduce((s, { p, q }) => s + p * q, 0); return [total, total.toFixed(2), Math.round(total * 100) / 100, +total.toFixed(1)]
---
const { data: { items: [first, ...others] = [] } = {}, ok = false } = { data: { items: [1, 2, 3] } }; return { first, others, ok }
---
const s = "abc"; let r = ""; for (let i = s.length - 1; i >= 0; i--) r += s[i]; return [r, s.split("").reverse().join("")]
---
return [["a", "B", "c"].sort((x, y) => x.localeCompare(y)), "a".localeCompare("b"), "b".localeCompare("a"), "a".localeCompare("a"), "résumé".localeCompare("resume") !== 0]
---
return ["1", "2", "3"].map(Number).concat(["4", "5"].map(x => parseInt(x))).filter(Boolean).map(String)
---
return [null, undefined, 0, "", "a", [], NaN].filter(Boolean).length
---
return missing.field
---
const c = 1; c = 2; return c
---
return undefined.foo
---
null.f()
---
return (5)()
---
throw new Error("top")
---
return [].reduce((a, b) => a)
---
return "x".repeat(-1)
---
new Array(-1)
---
return [..."ab", ...5]
---
return JSON.stringify((() => { const a = {}; a.a = a; return a })())
---
let n = 0; const f = () => { n++; f() }; try { f() } catch (e) { return [e instanceof RangeError, n > 100] }
---
const o = { toString() { return "custom" } }; return o.toString()
---
const l = ["a"]; l.foo = 1; return [l.foo, l.length, JSON.stringify(l)]
---
return [new Error("m").message, new TypeError("t").name, JSON.stringify(new Error("m")), { ...new Error("m") }]
---
const e = new Error("a"); e.code = 7; try { throw e } catch (x) { return [x.code, x === e] }
---
return [1, 2, 3, 4].map((x, i, l) => l[i + 1] - x).slice(0, -1)
---
const wait = ms => ms; for await (const x of [1, 2]) await wait(x); return "done"
---
return [..."x"].concat("y", ["z"]).join("") + "a".concat("b", 1)
---
return [Number("  12.50  "), Number("1 2"), Number("."), Number("-"), Number("+5"), Number("Infinity"), Number("inf"), Number("1_0"), Number("0x"), -"Infinity"].map(String)
---
return [9007199254740993, 0.1 * 3, 4.35 * 100, 1.1 + 2.2, 123e-20, 1e300 * 10, 4.9e-322]
---
const f = n => n > 0 ? f(n - 1) + 1 : 0; return f(900)
---
let a = 0; for (const x of [1, 2, 3]) { const y = x; const g = () => y + a; a = g() } return a
---
const fs = {}; for (const n of ["a", "b"]) { fs[n] = (x) => n + x } return [fs.a(1), fs["b"](2)]
---
let v = 1; { const g = () => v; v = 2; { let v = 3 } v = g() + 1 } return v
---
const o = { a: 1 }; for (const k of ["a", "b"]) { if (!(k in o)) o[k] = {}; else o[k] += 1 } return o
---
return [1, 2, 3].indexOf("2") === -1 && ["1"].indexOf("1") === 0
---
return "a-b_c d".split(/[-_ ]/).map((w, i) => i ? w[0].toUpperCase() + w.slice(1) : w).join("")
---
return typeof missing
---
const sales = { a: 3, b: 9, c: 5 }; return Object.entries(sales).sort(([, x], [, y]) => y - x).slice(0, 2).map(([k]) => k)
---
const out = []; for (const [i, x] of ["a", "b"].entries()) out.push(`${i}:${x}`); return out
---
const m = new Map([["a", { n: 1 }], ["b", { n: 2 }]]); return [...m].map(([k, { n }]) => k + n).concat(Array.from(m.values(), v => v.n))
---
async function main() { const r = await Promise.all([1, 2].map(async n => n + 1)); return { r } } return await main()
---
const x = [{ y: 5 }]; return [x?.[0]?.y ?? "none", x?.[3]?.y ?? "none", x.at(-1)?.y]
---
const o = {}; if (!o.name) { try { throw new Error(`missing ${"name"}`) } catch (err) { return { ok: false, error: err.message } } } return { ok: true }
---
return (
  [1, 2, 3]
    .map((n) => {
      // double it
      return n * 2;
    })
    .filter(Boolean)
);
---
const hour = 14; const part = hour < 12
  ? "morning"
  : hour < 18
    ? "afternoon"
    : "evening"; return part
---
const pad = n => String(n).padStart(2, "0"); const minutes = 135; return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`
---
const toMinutes = t => { const [h, m] = t.split(":").map(Number); return h * 60 + m }; return [toMinutes("09:30"), toMinutes("21:05") - toMinutes("20:50")]
---
const busy = [["09:00", "10:00"], ["09:30", "11:00"], ["13:00", "14:00"]]; const merged = []; for (const [s, e] of busy.sort((a, b) => a[0].localeCompare(b[0]))) { const last = merged[merged.length - 1]; if (last && s <= last[1]) last[1] = e > last[1] ? e : last[1]; else merged.push([s, e]) } return merged
---
const a = new Date("2026-01-05T09:00:00Z"), b = new Date("2026-01-12T17:30:00Z"); return { days: Math.floor((b - a) / 86400000), hours: Math.round((b - a) / 36e5), iso: new Date(+a + 864e5).toISOString().split("T")[0], weekday: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][a.getUTCDay()] }
---
const text = "Meeting at 10:30, call at 14:15 and lunch at 12:00"; return text.match(/\d{2}:\d{2}/g).sort()
---
const csv = "name,age\nAda,36\nAlan,41"; const [head, ...rows] = csv.split("\n").map(l => l.split(",")); return rows.map(r => Object.fromEntries(r.map((v, i) => [head[i], isNaN(v) ? v : +v])))
---
const md = "# Title\n\n- one\n- two\n\n## Next"; return { heads: md.split("\n").filter(l => /^#+\s/.test(l)).map(l => l.replace(/^#+\s*/, "")), items: md.split("\n").filter(l => l.startsWith("- ")).length }
---
const slug = s => s.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""); return slug("  Hello, World! It's me  ")
---
const url = "https://example.com/a/b?x=1&y=two#top"; const [, host, path, query] = url.match(/^https?:\/\/([^/]+)([^?#]*)\??([^#]*)/); return { host, path, query: Object.fromEntries(query.split("&").map(p => p.split("="))) }
---
const a = [1, 2, 3], b = [2, 3, 4]; const set = new Set(b); return { both: a.filter(x => set.has(x)), either: [...new Set([...a, ...b])], only: a.filter(x => !set.has(x)) }
---
const l = [4, 8, 15, 16, 23, 42]; const sum = l.reduce((a, b) => a + b, 0), mean = sum / l.length; const mid = l.length / 2; return { sum, mean, median: (l[mid - 1] + l[mid]) / 2, sd: Math.sqrt(l.reduce((s, x) => s + (x - mean) ** 2, 0) / l.length).toFixed(3), max: Math.max(...l) }
---
const tree = { v: 1, kids: [{ v: 2, kids: [] }, { v: 3, kids: [{ v: 4, kids: [] }] }] }; const walk = (n, d = 0) => [[n.v, d], ...n.kids.flatMap(k => walk(k, d + 1))]; return walk(tree)
---
const queue = [[0, 0]], seen = new Set(["0,0"]); let steps = 0; while (queue.length) { const [x, y] = queue.shift(); steps++; for (const [dx, dy] of [[1, 0], [0, 1]]) { const nx = x + dx, ny = y + dy, key = `${nx},${ny}`; if (nx > 3 || ny > 3 || seen.has(key)) continue; seen.add(key); queue.push([nx, ny]) } } return steps
---
const l = Array(3).fill().map((_, i) => i * i); return [l, [] instanceof Array, new Array(2).fill("x").join("")]
---
let { a, b = 2 } = { a: 1 }, c = 3; return a + b + c
---
const o = { "content-type": 1, 2: "two" }; const { "content-type": type } = o; return [type, o["2"], o[2]]
---
const f = async () => { for (let i = 0; i < 3; i++) { try { if (i < 2) throw new Error("again " + i); return i } catch (e) { if (i === 2) throw e } } }; return await f()
---
const s = "The quick brown fox"; return [s.split(" ").map(w => w[0]).join(""), s.replace(/\b\w/g, c => c.toUpperCase()), s.length > 10 ? s.slice(0, 10) + "…" : s, s.split("").filter(c => "aeiou".includes(c)).length]
---
const o = { a: undefined, b: null }; return ["a" in o, o.hasOwnProperty("a"), Object.keys(o).length, o.a ?? "x", o.b ?? "y", JSON.stringify(o)]
---
const l = [1, 2, 3, 4, 5, 6, 7]; const pages = []; for (let i = 0; i < l.length; i += 3) pages.push(l.slice(i, i + 3)); l.length = 0; return [pages, l]
---
return [(12.345).toFixed(1), `${(0.256 * 100).toFixed(1)}%`, "$" + (1234.5).toFixed(2), Math.round(12.345 * 10) / 10, (5).toString().padStart(3, "0"), 5..toFixed(1)]
---
return `a${1}b${`c${2}`}d` + `$` + `\${x}` + "${y}"
---
var total = 0; for (var i = 0; i < 4; i++) { total += i } return total
---
const r = []; for (let i = 3; i--;) r.push(i); let j = 0; for (; ;) { if (j++ > 2) break } return [r, j]
---
const a = [1, 2, 3]; const [x, ...[y, z]] = a; const { length } = a; return [x, y, z, length]
---
const g = { f() { return this === g }, h: function () { return typeof this }, k: () => typeof 1 }; return [g.f(), g.h(), g.k()]
---
return [..."aab"].reduce((m, c) => m.set(c, (m.get(c) ?? 0) + 1), new Map()).get("a")
---
return ["b1", "a2"].toSorted().concat(["z"].flat()).map((s, i, { length }) => s + length)
---
if (1) { function inner() { return 7 } return inner() }
---
const e = new RangeError("r"); return [e instanceof Error, e instanceof RangeError, `${e}`, e.name, Object.keys(e)]
---
let x = 0; { x = 1; let y = x; x += y } return x
---
/* leading */ // comment
return /* mid */ 1 // end
---
return [1,2,3,].length + [,].length + ((a, b,) => 1)(1, 2,)
---
const { x = 1, ...others } = { y: 2, z: { w: 3 } }; others.z.w++; return { x, others }
---
return [1.5.toFixed(0), 2..toString(), 1.5.toFixed(1) + 1..toFixed(2)]
---
const f = function () { return { a: 1 } }, { a } = f(), g = [1, 2], [h] = g; return [a, h]
---
const total = { a: [1, 2] }.a.length, next = 5; return total + next
---
const handlers = { add: (a, b) => a + b, mul: (a, b) => a * b }; return ["add", "mul"].map(k => handlers[k](3, 4))
---
const m = {}; m.f = x => x * 2; m["g"] = x => m.f(x) + 1; return [m.f(2), m["g"](2)]
---
const m = new Map([[NaN, 1], ["b", 2]]); const s = new Set([1, NaN]); return [[...m].map(([k, v]) => String(k) + v), [...m.keys()].map(String), [...s.entries()].length, [...s.values()].map(String), m.get(NaN), [...m.values()]]
---
const o = { a: undefined }; return [o.hasOwnProperty("a"), Object.hasOwn(o, "b"), "aXbX".replace("X", "$"), "abc".replace("c", ""), "abc".replaceAll("", "."), "a.b".replaceAll(".", "$&$&")]
---
return [[1, 2, 3, 4].fill(0, 1, -1), [1, 2, 1].lastIndexOf(1), [1, 2].concat(3, [4, [5]]), "x".padStart(5, "abc"), "x".padEnd(4, ""), "x".padEnd(6, "ab"), "x".padStart(3, 0), "abc".at(-2), [1, 2, 3].at(-9)]
---
const t = "a b", gap = t.indexOf(" "), head = gap < 0 ? t : t.slice(0, gap), last = head.endsWith("b"), n = last ? { a: 1 } : [2], m = 3; return [gap, head, last, n, m]
---
let x = 1 ? (y => y ? 1 : 2)(0) : 3, z = x ? 0 ? 1 : 2 : 3, w = [x ? 1 : 2, 5]; { const q = x ? 7 : 8, r = 9; return [x, z, w, q, r] }
---
const k = "a", x = k ? { a: 1 }[k] : 0, y = { b: 5 }["b"] - 1, z = function () { return 7 }(), w = [1]
[0], v = { c: { d: 2 } }.c.d + 1, u = ({})
+ 1, t = 4; return [x, y, z, w, v, u, t]
