// Rewrites the student's JavaScript so that it reports each line as it runs,
// with the variables in scope. This is how the page gets the executed_lines
// feature, because JavaScript has no hook that reports lines.
//
// Every insertion goes on the line it reports, so the line numbers in the
// rewritten code match the student's.

import { parse, type Node as AcornNode } from "./acorn/acorn.mjs";
import { GLOBAL } from "./tracer.mts";

// The global that the rewritten code calls. tracer.ts has what each call does.
export const HOOK = "__trace";

export interface SyntaxProblem {
  message: string;
  line: number;
  column: number;
}

export type Instrumented = { code: string; insertions: { at: number; text: string }[] } | { problem: SyntaxProblem };

type Tree = AcornNode & { [key: string]: any };

interface Scope {
  names: string[];
  parent: Scope | null;
  // The code that gives the depth of the running function.
  depth: string;
}

const FUNCTIONS = ["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"];

export function instrument(code: string): Instrumented {
  const arrows: number[] = [];
  let program: Tree;
  try {
    program = parse(code, {
      ecmaVersion: "latest",
      sourceType: "module",
      locations: true,
      allowHashBang: true,
      onToken: (token) => {
        if (token.type.label === "=>") arrows.push(token.end);
      }
    });
  } catch (error) {
    const { message, loc } = error as { message: string; loc?: { line: number; column: number } };
    return { problem: { message: message.replace(/ \(\d+:\d+\)$/, ""), line: loc?.line ?? 0, column: (loc?.column ?? -1) + 1 } };
  }

  const insertions: { at: number; text: string }[] = [];
  const insert = (at: number, text: string) => insertions.push({ at, text });
  const lineOf = (node: Tree): number => node.loc!.start.line;

  // The variables that code in a scope can see, as functions that read them.
  // Reading one that isn't set yet throws, so each is read on its own.
  function variables(scope: Scope, keep: (name: string) => boolean = () => true): string {
    const seen = new Set<string>();
    const found: string[] = [];
    for (let at: Scope | null = scope; at; at = at.parent) {
      for (const name of at.names) {
        if (seen.has(name)) continue;
        seen.add(name);
        // The tracer keeps the program's own variables apart from a function's.
        if (keep(name)) found.push(`"${at.parent ? "" : GLOBAL}${name}":()=>${name}`);
      }
    }
    return `{${found.join(",")}}`;
  }

  // The report of a line. own names the variables that the line itself sets,
  // such as a loop's counter, which belong to the line and not the one before it.
  function report(hook: string, line: number, scope: Scope, own: string[] = []): string {
    const isOwn = (name: string) => own.indexOf(name) !== -1;
    const mine = own.length > 0 ? `,${variables(scope, isOwn)}` : "";
    return `${HOOK}.${hook}(${line},${scope.depth},${variables(scope, (name) => !isOwn(name))}${mine})`;
  }

  function within(parent: Scope, names: string[]): Scope {
    return { names, parent, depth: parent.depth };
  }

  // Runs through a list of statements. A statement that starts on the same line
  // as the one before it is part of that line, so it isn't reported again.
  function body(statements: Tree[], scope: Scope, line: number): void {
    for (const each of statements) line = statement(each, scope, line);
  }

  function block(node: Tree, scope: Scope, line: number): void {
    body(node.body, within(scope, declaredIn(node.body)), line);
  }

  // The one statement after an if, an else or a loop. It gets braces, so that
  // the report can go in front of it.
  function single(node: Tree, scope: Scope, line: number): void {
    if (node.type === "BlockStatement") return block(node, scope, line);
    if (node.type === "EmptyStatement" || node.type === "FunctionDeclaration") return void statement(node, scope, line);
    insert(node.start, "{");
    statement(node, scope, line);
    insert(node.end, "}");
  }

  // Reports a line each time an expression runs, such as a loop's test.
  function wrap(node: Tree, scope: Scope, call: string): void {
    insert(node.start, `(${call},`);
    expression(node, scope);
    insert(node.end, ")");
  }

  // Returns the line the statement starts on, for the statement after it.
  function statement(node: Tree, scope: Scope, previous: number, at = node.start): number {
    const line = lineOf(node);
    const reportLine = () => {
      if (line !== previous) insert(at, report("l", line, scope) + ";");
    };

    switch (node.type) {
      case "FunctionDeclaration":
        func(node, scope);
        return previous;
      case "EmptyStatement":
      case "ImportDeclaration":
        return previous;
      case "BlockStatement":
        block(node, scope, previous);
        return line;
      case "LabeledStatement":
        // A report between a label and its loop would break the label.
        return statement(node.body, scope, previous, at);
      case "WhileStatement":
        wrap(node.test, scope, report("l", line, scope));
        single(node.body, scope, line);
        return line;
      case "DoWhileStatement":
        single(node.body, scope, previous);
        wrap(node.test, scope, report("l", lineOf(node.test), scope));
        return line;
      case "ForStatement": {
        const own = node.init?.type === "VariableDeclaration" ? patternNames(node.init) : [];
        const inner = node.init?.kind === "var" || own.length === 0 ? scope : within(scope, own);
        const again = report("l", line, inner, own);
        if (node.init) expression(node.init, scope);
        // The test runs before every turn of the loop, so the report goes there.
        if (node.test) wrap(node.test, inner, again);
        else reportLine();
        if (node.update) {
          if (node.test) expression(node.update, inner);
          else wrap(node.update, inner, again);
        }
        single(node.body, inner, line);
        return line;
      }
      case "ForInStatement":
      case "ForOfStatement": {
        const own = patternNames(node.left);
        const inner = node.left.type === "VariableDeclaration" && node.left.kind !== "var" ? within(scope, own) : scope;
        wrap(node.right, scope, report("p", line, scope));
        const turn = report("n", line, inner, own) + ";";
        if (node.body.type === "BlockStatement") {
          insert(node.body.start + 1, turn);
          block(node.body, inner, line);
        } else {
          insert(node.body.start, "{" + turn);
          statement(node.body, inner, line);
          insert(node.body.end, "}");
        }
        return line;
      }
      case "IfStatement":
        reportLine();
        branches(node, scope, line);
        return line;
      case "TryStatement":
        block(node.block, scope, previous);
        if (node.handler) handler(node.handler, scope);
        if (node.finalizer) block(node.finalizer, scope, lineOf(node.finalizer));
        return line;
      case "SwitchStatement": {
        reportLine();
        expression(node.discriminant, scope);
        const inner = within(scope, declaredIn(node.cases.flatMap((each: Tree) => each.consequent)));
        for (const each of node.cases) {
          if (each.test) expression(each.test, inner);
          body(each.consequent, inner, line);
        }
        return line;
      }
      case "WithStatement":
        reportLine();
        expression(node.object, scope);
        single(node.body, scope, line);
        return line;
      default:
        // A directive such as "use strict" only works as the first thing in its body.
        if (node.directive) return previous;
        reportLine();
        expression(node, scope);
        return line;
    }
  }

  function branches(node: Tree, scope: Scope, line: number): void {
    expression(node.test, scope);
    single(node.consequent, scope, line);
    const other: Tree | null = node.alternate;
    if (!other) return;
    if (other.type !== "IfStatement") return single(other, scope, line);
    const otherLine = lineOf(other);
    if (otherLine === line) {
      branches(other, scope, line);
    } else {
      // An else if is reached without passing a statement of its own, so its test reports its line.
      insert(other.test.start, `(${report("l", otherLine, scope)},`);
      branches(other, scope, otherLine);
      insert(other.test.end, ")");
    }
  }

  // A catch gets whatever the code threw, which includes the signal that the
  // run is over. The hook throws that signal again, so the run still stops.
  function handler(node: Tree, scope: Scope): void {
    const inner = within(scope, node.param ? patternNames(node.param) : []);
    if (!node.param) insert(node.body.start, "(__thrown)");
    if (!node.param || node.param.type === "Identifier") {
      insert(node.body.start + 1, `${HOOK}.c(${node.param ? node.param.name : "__thrown"});`);
    }
    block(node.body, inner, lineOf(node));
  }

  // Looks through anything that isn't a statement for the functions inside it.
  function expression(node: Tree, scope: Scope): void {
    if (FUNCTIONS.indexOf(node.type) !== -1) return func(node, scope);
    if (node.type === "StaticBlock") return block(node, scope, -1);
    for (const child of children(node)) expression(child, scope);
  }

  // A function notes its depth as it starts, and gives it up however it ends.
  function func(node: Tree, scope: Scope): void {
    for (const param of node.params) expression(param, scope);
    const names = node.params.flatMap(patternNames);
    const start = `const __d=${HOOK}.i();try{`;
    const end = `}finally{${HOOK}.o(__d)}`;

    if (node.body.type !== "BlockStatement") {
      const inner: Scope = { names, parent: scope, depth: "__d" };
      const arrow = arrows.filter((offset) => offset <= node.body.start).pop()!;
      insert(arrow, `{${start}${report("l", lineOf(node.body), inner)};return(`);
      expression(node.body, inner);
      insert(node.end, `)${end}}`);
      return;
    }

    const statements: Tree[] = node.body.body;
    const directives = statements.filter((each) => each.directive);
    const inner: Scope = { names: [...names, ...hoistedIn(node.body), ...declaredIn(statements)], parent: scope, depth: "__d" };
    insert(directives.length > 0 ? directives[directives.length - 1].end : node.body.start + 1, start);
    body(statements, inner, -1);
    // The last line's changes have no later line to be reported with.
    insert(node.body.end - 1, `;${HOOK}.e(__d,${variables(inner)})${end}`);
  }

  const top: Scope = { names: [...hoistedIn(program), ...declaredIn(program.body)], parent: null, depth: "0" };
  body(program.body, top, -1);
  const last: Tree | undefined = program.body[program.body.length - 1];
  if (last) insert(last.end, `;${HOOK}.e(0,${variables(top)})`);

  // Array.prototype.sort is stable, so insertions at one place keep the order they were made in.
  insertions.sort((a, b) => a.at - b.at);
  let result = "";
  let from = 0;
  for (const { at, text } of insertions) {
    result += code.slice(from, at) + text;
    from = at;
  }
  return { code: result + code.slice(from), insertions };
}

function children(node: Tree): Tree[] {
  const found: Tree[] = [];
  for (const key of Object.keys(node)) {
    const value = node[key];
    if (Array.isArray(value)) found.push(...value.filter((each) => each && typeof each.type === "string"));
    else if (value && typeof value.type === "string") found.push(value);
  }
  return found;
}

// The names a declaration or a pattern sets.
function patternNames(node: Tree | null): string[] {
  if (!node) return [];
  switch (node.type) {
    case "Identifier":
      return [node.name];
    case "VariableDeclaration":
      return node.declarations.flatMap((each: Tree) => patternNames(each.id));
    case "ObjectPattern":
      return node.properties.flatMap((each: Tree) => patternNames(each.type === "Property" ? each.value : each));
    case "ArrayPattern":
      return node.elements.flatMap(patternNames);
    case "AssignmentPattern":
      return patternNames(node.left);
    case "RestElement":
      return patternNames(node.argument);
    default:
      return [];
  }
}

// The let and const variables that belong to a list of statements.
function declaredIn(statements: Tree[]): string[] {
  return statements.filter((each) => each.type === "VariableDeclaration" && each.kind !== "var").flatMap(patternNames);
}

// The var variables anywhere in a function or a program, which belong to all of it.
function hoistedIn(node: Tree): string[] {
  const names: string[] = [];
  for (const child of children(node)) {
    if (FUNCTIONS.indexOf(child.type) !== -1 || child.type === "ClassDeclaration" || child.type === "ClassExpression") continue;
    if (child.type === "VariableDeclaration" && child.kind === "var") names.push(...patternNames(child));
    names.push(...hoistedIn(child));
  }
  return names;
}
