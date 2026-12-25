import { describe, expect, it } from 'vitest'
import { cls, lines, projectOf } from './helpers'

const of = (code: string) => lines(projectOf({ 'A.java': code }))

describe('relationship inference', () => {
  it('reads extends and implements', () => {
    expect(of('class Animal {} interface Pet {} class Dog extends Animal implements Pet {}')).toEqual([
      'Dog inheritance Animal', 'Dog realization Pet',
    ])
  })
  it('treats interface extends interface as inheritance', () => {
    expect(of('interface A {} interface B extends A {}')).toEqual(['B inheritance A'])
  })
  it('treats enums and records implementing an interface as realization', () => {
    expect(of('interface A {} enum E implements A { X } record R(int x) implements A {}')).toEqual([
      'E realization A', 'R realization A',
    ])
  })
  it.each([
    ['new at the declaration', 'private Engine engine = new Engine();', 'composition'],
    ['new in the constructor', 'Engine engine; Car() { this.engine = new Engine(); }', 'composition'],
    ['new without this', 'Engine engine; Car() { engine = new Engine(); }', 'composition'],
    ['new in an initializer block', 'Engine engine; { engine = new Engine(); }', 'composition'],
    ['a constructor parameter', 'Engine engine; Car(Engine engine) { this.engine = engine; }', 'aggregation'],
    ['a null-checked parameter', 'Engine e; Car(Engine x) { e = Objects.requireNonNull(x); }', 'aggregation'],
    ['a setter parameter', 'Engine engine; void setEngine(Engine engine) { this.engine = engine; }', 'aggregation'],
    ['nothing at all', 'Engine engine;', 'association'],
    ['new inside an ordinary method', 'Engine e; void go() { e = new Engine(); }', 'association'],
    ['a local that shadows the field', 'Engine engine; Car() { Engine engine; engine = new Engine(); }', 'association'],
    ['both new and a parameter', 'Engine e; Car() { e = new Engine(); } Car(Engine x) { e = x; }', 'composition'],
  ])('uses %s', (_, body, type) => {
    expect(of(`class Engine {} class Car { ${body} }`)).toEqual([`Car ${type} Engine 1`])
  })
  it.each(['List<X> f', 'Set<X> f', 'X[] f', 'X f[]', 'Map<String, X> f', 'Map<String, List<X>> f', 'List<? extends X> f'])(
    'links %s to X with 0..*',
    (field) => expect(of(`class X {} class A { ${field}; }`)).toEqual(['A association X 0..*']),
  )
  it('uses 0..1 for Optional', () => {
    expect(of('class X {} class A { Optional<X> x; }')).toEqual(['A association X 0..1'])
  })
  it('draws one link for each field', () => {
    expect(of('class P {} class Line { P a = new P(); P b; }')).toEqual(['Line association P 1', 'Line composition P 1'])
  })
  it.each([
    ['parameter', 'void f(X x) {}'], ['return type', 'X f() { return null; }'], ['local variable', 'void f() { X x = null; }'],
    ['loop variable', 'void f() { for (X x : all()) {} }'], ['map key', 'Map<X, String> f;'],
  ])('uses a dependency for a %s', (_, body) => {
    expect(of(`class X {} class A { ${body} }`)).toEqual(['A dependency X'])
  })
  it('skips a dependency when a stronger link exists in either direction', () => {
    expect(of('class X { void f(A a) {} } class A { X x; void g(X y) {} }')).toEqual(['A association X 1'])
  })
  it('does not confuse a type parameter with a class', () => {
    expect(of('class T {} class Box<T> { T value; <X> void f(X x) {} } class X {}')).toEqual([])
  })
  it('links a class to itself', () => {
    expect(of('class Node { Node next; }')).toEqual(['Node association Node 1'])
  })
  it('treats record components as handed in', () => {
    expect(of('class X {} record R(X x, List<X> many) {}')).toEqual(['R aggregation X 0..*', 'R aggregation X 1'])
  })
  it('resolves nested classes and packages', () => {
    const p = projectOf({
      'a/Item.java': 'package a; public class Item {}',
      'b/Item.java': 'package b; public class Item {}',
      'b/Box.java': 'package b; class Box { Item own; Outer.Inner in; } class Outer { static class Inner {} }',
      'c/Use.java': 'package c; import a.Item; class Use { Item i; java.util.List<b.Item> bs; }',
    })
    const pack = (id: string) => p.classes.find((c) => c.id === id)!.packageName
    const itemIds = p.classes.filter((c) => c.name === 'Item')
    expect(itemIds.map((c) => pack(c.id))).toEqual(['a', 'b'])
    expect(lines(p)).toEqual([
      'Box association Item 1', 'Box association Outer.Inner 1', 'Use association Item 0..*', 'Use association Item 1',
    ])
  })
})

describe('members', () => {
  it('reads kinds, visibility and modifiers', () => {
    const p = projectOf({
      'A.java': `abstract class A { public static final int MAX = 1, MIN = 0; protected A() {} abstract void f(int a, String... b); long g()[] { return null; } }
        interface I { int X = 1; void m(); default void d() {} } enum E { P, Q; E() {} int n; }`,
    })
    const a = cls(p, 'A')
    expect(a.kind).toBe('abstract')
    expect(a.fields.map((f) => [f.name, f.visibility, f.isStatic, f.isFinal])).toEqual([
      ['MAX', 'public', true, true], ['MIN', 'public', true, true],
    ])
    expect(a.methods).toEqual([
      { name: 'A', returnType: null, params: [], visibility: 'protected', isStatic: false, isAbstract: false },
      {
        name: 'f', returnType: 'void', params: [{ name: 'a', type: 'int' }, { name: 'b', type: 'String...' }],
        visibility: 'package', isStatic: false, isAbstract: true,
      },
      { name: 'g', returnType: 'long[]', params: [], visibility: 'package', isStatic: false, isAbstract: false },
    ])
    expect(cls(p, 'I').methods.map((m) => [m.name, m.isAbstract, m.visibility])).toEqual([
      ['m', true, 'public'], ['d', false, 'public'],
    ])
    expect(cls(p, 'E').constants).toEqual(['P', 'Q'])
    expect(cls(p, 'E').methods[0].visibility).toBe('private')
  })
})
