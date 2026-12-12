import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import ts from 'typescript';

async function files(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  return (
    await Promise.all(
      entries.map((entry) =>
        entry.isDirectory()
          ? files(resolve(directory, entry.name))
          : [resolve(directory, entry.name)],
      ),
    )
  ).flat();
}

const root = resolve(import.meta.dirname, '..');
const sourceRoot = resolve(root, 'src');
const desktopRoot = resolve(root, 'desktop');
const failures = [];
const vendor =
  /^(?:@earendil-works\/|@composio\/|@chat-adapter\/|@whiskeysockets\/|@1password\/|@modelcontextprotocol\/|@huggingface\/|@pedrobef\/|@spelling-creator\/|@audio\/|chat$|agent-browser$|posthog-node$|pi-web-access(?:\/|$))/;

function resolveLocal(fromFile, specifier) {
  if (!specifier.startsWith('.')) return null;
  const base = resolve(dirname(fromFile), specifier);
  const candidates = [
    base,
    base.replace(/\.js$/, '.ts'),
    base.replace(/\.js$/, '.tsx'),
    base.replace(/\.mjs$/, '.mts'),
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}.mjs`,
    `${base}.cjs`,
    resolve(base, 'index.ts'),
    resolve(base, 'index.tsx'),
    resolve(base, 'index.mjs'),
    resolve(base, 'index.js'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return relative(root, candidate).replaceAll('\\', '/');
  }
  return null;
}

function isProcessNode(node, source, aliases) {
  if (ts.isIdentifier(node) && (node.text === 'process' || aliases.has(node.text))) return true;
  if (
    ts.isPropertyAccessExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === 'globalThis' &&
    node.name.text === 'process'
  )
    return true;
  return node.getText(source) === 'globalThis.process';
}

function readsProcessEnv(node, source, aliases) {
  if (
    ts.isPropertyAccessExpression(node) &&
    node.name.text === 'env' &&
    isProcessNode(node.expression, source, aliases)
  )
    return true;
  if (
    ts.isElementAccessExpression(node) &&
    node.argumentExpression &&
    ts.isStringLiteralLike(node.argumentExpression) &&
    node.argumentExpression.text === 'env' &&
    isProcessNode(node.expression, source, aliases)
  )
    return true;
  if (
    ts.isVariableDeclaration(node) &&
    ts.isObjectBindingPattern(node.name) &&
    node.initializer &&
    isProcessNode(node.initializer, source, aliases) &&
    node.name.elements.some((el) => (el.propertyName ?? el.name).getText(source) === 'env')
  )
    return true;
  if (
    ts.isImportDeclaration(node) &&
    ts.isStringLiteralLike(node.moduleSpecifier) &&
    (node.moduleSpecifier.text === 'node:process' || node.moduleSpecifier.text === 'process') &&
    node.importClause?.namedBindings &&
    ts.isNamedImports(node.importClause?.namedBindings) &&
    node.importClause.namedBindings.elements.some(
      (el) => (el.propertyName ?? el.name).text === 'env',
    )
  )
    return true;
  return false;
}

function processImportAliases(source) {
  const aliases = new Set();
  for (const statement of source.statements) {
    if (
      ts.isImportDeclaration(statement) &&
      ts.isStringLiteralLike(statement.moduleSpecifier) &&
      (statement.moduleSpecifier.text === 'node:process' ||
        statement.moduleSpecifier.text === 'process')
    ) {
      const clause = statement.importClause;
      if (clause?.name) aliases.add(clause.name.text);
      if (clause?.namedBindings && ts.isNamespaceImport(clause.namedBindings))
        aliases.add(clause.namedBindings.name.text);
    }
  }
  return aliases;
}

function importIsTypeOnly(node) {
  if (ts.isImportDeclaration(node)) {
    const clause = node.importClause;
    if (!clause) return false;
    if (clause.isTypeOnly) return true;
    if (clause.name) return false;
    const bindings = clause.namedBindings;
    return Boolean(
      bindings &&
      ts.isNamedImports(bindings) &&
      bindings.elements.length &&
      bindings.elements.every((el) => el.isTypeOnly),
    );
  }
  if (ts.isExportDeclaration(node)) {
    if (node.isTypeOnly) return true;
    const clause = node.exportClause;
    return Boolean(
      clause &&
      ts.isNamedExports(clause) &&
      clause.elements.length &&
      clause.elements.every((el) => el.isTypeOnly),
    );
  }
  return false;
}

const visibleAttributes = new Set([
  'aria-label',
  'aria-description',
  'aria-roledescription',
  'alt',
  'label',
  'title',
  'placeholder',
  'description',
  'hint',
  'heading',
  'subtitle',
  'tooltip',
]);

function checkView(node, source, problem) {
  const report = (message) =>
    problem(
      `line ${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}: ${message}`,
    );
  if (
    (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
    node.tagName.getText(source) === 'Button'
  ) {
    const attrs = node.attributes.properties.filter(ts.isJsxAttribute);
    const icon = attrs.some(
      (attr) =>
        attr.name.getText(source) === 'size' &&
        attr.initializer &&
        ts.isStringLiteral(attr.initializer) &&
        attr.initializer.text === 'icon',
    );
    const hasName = attrs.some((attr) =>
      ['title', 'aria-label', 'aria-labelledby'].includes(attr.name.getText(source)),
    );
    const renderProp =
      ts.isJsxExpression(node.parent) &&
      ts.isJsxAttribute(node.parent.parent) &&
      node.parent.parent.name.getText(source) === 'render';
    if (
      icon &&
      !hasName &&
      !renderProp &&
      (ts.isJsxSelfClosingElement(node) || !node.parent.getText(source).includes('sr-only'))
    )
      report('Give the icon button an accessible name from web/strings.');
  }
  if (
    ts.isStringLiteralLike(node) &&
    !ts.isJsxAttribute(node.parent) &&
    /^\p{Lu}[\p{L}’'-]*\s+\p{L}[\p{L}’'-]*\s+\p{L}/u.test(node.text) &&
    !ts.isLiteralTypeNode(node.parent) &&
    !ts.isBinaryExpression(node.parent)
  )
    report('Move the display text to web/strings.');
  if (ts.isJsxAttribute(node)) {
    const name = node.name.getText(source);
    if (['innerHTML', 'outerHTML', 'dangerouslySetInnerHTML', 'v-html'].includes(name))
      report('Render text as a Vue child. Use SandboxedFrame for HTML files.');
    if (name === 'className' && /^[a-z]/.test(node.parent.parent.tagName.getText(source)))
      report('Use class for native Vue elements.');
  }
  if (ts.isJsxText(node) && /\p{L}/u.test(node.text))
    report('Use a string from web/strings for visible text.');
  if (
    ts.isPropertyAssignment(node) &&
    (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) &&
    visibleAttributes.has(node.name.text) &&
    ts.isStringLiteralLike(node.initializer) &&
    /\p{L}/u.test(node.initializer.text)
  )
    report('Use a named string from web/strings for this display property.');
  if (ts.isJsxAttribute(node) || (ts.isJsxExpression(node) && !ts.isJsxAttribute(node.parent))) {
    const attr = ts.isJsxAttribute(node);
    if (attr) {
      const name = node.name.getText(source);
      if (
        !visibleAttributes.has(name) &&
        !name.endsWith('Label') &&
        !(name === 'content' && node.parent.parent.tagName.getText(source) === 'Tooltip')
      )
        return;
    }
    function checkText(value) {
      if (!value) return;
      if (ts.isJsxExpression(value) || ts.isParenthesizedExpression(value))
        checkText(value.expression);
      else if (ts.isConditionalExpression(value)) {
        checkText(value.whenTrue);
        checkText(value.whenFalse);
      } else if (
        ts.isBinaryExpression(value) &&
        [
          ts.SyntaxKind.AmpersandAmpersandToken,
          ts.SyntaxKind.BarBarToken,
          ts.SyntaxKind.QuestionQuestionToken,
        ].includes(value.operatorToken.kind)
      )
        checkText(value.right);
      else if (
        ts.isTemplateExpression(value) &&
        [value.head, ...value.templateSpans.map((span) => span.literal)].some((part) =>
          /\p{L}/u.test(part.text),
        )
      )
        report('Use a typed message function from web/strings.');
      else if (ts.isStringLiteralLike(value) && /\p{L}/u.test(value.text))
        report('Use a named string from web/strings.');
    }
    checkText(attr ? node.initializer : node.expression);
  }
}

for (const file of [
  ...(await files(resolve(sourceRoot, 'web'))),
  ...(await files(resolve(desktopRoot, 'ui'))),
]) {
  if (!file.endsWith('.css') || file === resolve(sourceRoot, 'web/theme.css')) continue;
  const css = await readFile(file, 'utf8');
  for (const [index, line] of css.split('\n').entries()) {
    if (/(?:^|[\s:, (])(?:#[a-f0-9]{3,8}\b|(?:rgba?|hsla?|oklch|oklab)\()/i.test(line))
      failures.push(
        `${relative(root, file)}:${index + 1}: Use a color variable from web/theme.css.`,
      );
  }
}

const srcFiles = (await files(sourceRoot)).filter(
  (file) => /\.[cm]?[jt]sx?$/.test(file) && !file.endsWith('.d.ts') && !file.endsWith('.d.mts'),
);
const desktopDirs = ['main', 'preload', 'runtime', 'ui'];
const desktopFiles = (await Promise.all(desktopDirs.map((dir) => files(resolve(desktopRoot, dir)))))
  .flat()
  .filter(
    (file) => /\.[cm]?[jt]sx?$/.test(file) && !file.endsWith('.d.ts') && !file.endsWith('.d.mts'),
  );

const runtimeGraph = new Map();

for (const file of [...srcFiles, ...desktopFiles]) {
  const relRoot = relative(root, file).replaceAll('\\', '/');
  const isSrc = relRoot.startsWith('src/');
  const name = isSrc ? relative(sourceRoot, file).replaceAll('\\', '/') : relRoot;
  const layer = isSrc ? name.split('/')[0] : `desktop/${relRoot.split('/')[1]}`;
  const source = ts.createSourceFile(
    file,
    await readFile(file, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  const problem = (message) => failures.push(`${name}: ${message}`);
  const runtimeEdges = new Set();
  const processAliases = processImportAliases(source);

  const view = layer === 'web' || layer === 'desktop/ui';
  const design = name.startsWith('web/design/');
  function inspect(node) {
    if (view && file.endsWith('.tsx')) checkView(node, source, problem);

    const specifier =
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier;
    const dynamic =
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0];
    const literal = specifier || dynamic;
    if (literal && ts.isStringLiteralLike(literal)) {
      const dependency = literal.text;
      if (view) {
        if (/^(react(?:-dom)?|@base-ui\/react)(?:\/|$)/.test(dependency))
          problem('Use Vue in the web and desktop clients.');
        if (!design && /^(reka-ui|@n8n\/design-system|@lucide\/vue)(?:\/|$)/.test(dependency))
          problem(`Use the controls and icons in web/design for ${dependency}.`);
        if (design && name !== 'web/design/n8n.ts' && dependency === '@n8n/design-system')
          problem('Import n8n controls from web/design/n8n.ts.');
        if (
          design &&
          dependency.startsWith('.') &&
          /^(src\/web\/(pages|components|hooks)\/|src\/web\/lib\/api\.)/.test(
            resolveLocal(file, dependency) ?? '',
          )
        )
          problem('Keep feature components, data requests and page state outside web/design.');
        if (name.startsWith('web/strings/') && !importIsTypeOnly(node))
          problem('Keep the text catalog independent of the runtime.');
      }
      const isTypeOnly = importIsTypeOnly(node);
      if (vendor.test(dependency) && layer !== 'providers')
        problem(`Vendor dependency ${dependency} belongs in providers.`);
      if (
        /^posthog-js(?:\/|$)/.test(dependency) &&
        name !== 'web/lib/analytics-client.ts' &&
        name !== 'web/lib/analytics.ts'
      )
        problem(`Analytics SDK ${dependency} belongs in web/lib/analytics-client.ts.`);
      if (dependency.startsWith('.')) {
        const resolvedRel = resolveLocal(file, dependency);
        if (resolvedRel && !isTypeOnly) runtimeEdges.add(resolvedRel);
        if (isSrc) {
          const target = relative(sourceRoot, resolve(dirname(file), dependency))
            .replaceAll('\\', '/')
            .split('/')[0];
          const allowed = {
            web: ['web', 'shared'],
            shared: ['shared'],
            ports: ['ports', 'shared'],
            runtime: ['runtime', 'ports', 'shared'],
            providers: ['providers', 'ports', 'shared'],
            server:
              name === 'server/composition.ts'
                ? ['server', 'runtime', 'providers', 'ports', 'shared']
                : ['server', 'ports', 'shared'],
          }[layer];
          if (
            !allowed?.includes(target) &&
            !(
              name === 'server/feedback-delivery.ts' &&
              dependency === '../providers/n8n/feedback.ts'
            )
          )
            problem(`Import of ${dependency} crosses the ${layer} boundary.`);
        } else {
          const targetPath = relative(root, resolve(dirname(file), dependency)).replaceAll(
            '\\',
            '/',
          );
          const targetTop = targetPath.startsWith('src/')
            ? `src/${targetPath.split('/')[1]}`
            : `desktop/${targetPath.split('/')[1]}`;
          const desktopAllowed = {
            'desktop/preload': ['desktop/preload'],
            'desktop/runtime': ['desktop/runtime', 'src/shared'],
            'desktop/ui': ['desktop/ui', 'src/web', 'src/shared'],
            'desktop/main': ['desktop/main', 'desktop/runtime', 'src/shared'],
          }[layer];
          const allowedHelperBridge =
            (relRoot === 'desktop/main/feedback.mjs' &&
              (targetPath === 'src/server/feedback-delivery.ts' ||
                targetPath === 'src/server/startup-feedback.ts')) ||
            (relRoot === 'desktop/main/engine.mjs' && targetPath === 'src/server/index.ts') ||
            (relRoot === 'desktop/main/onepassword.mjs' &&
              targetPath === 'src/providers/onepassword/helper.ts');
          if (!desktopAllowed?.includes(targetTop) && !allowedHelperBridge)
            problem(`Import of ${dependency} crosses the ${layer} boundary.`);
        }
      }
    }
    if (
      readsProcessEnv(node, source, processAliases) &&
      ['runtime', 'ports', 'shared', 'web', 'desktop/ui'].includes(layer)
    )
      problem('Environment configuration belongs in server composition.');
    ts.forEachChild(node, inspect);
  }
  inspect(source);
  runtimeGraph.set(relRoot, [...runtimeEdges]);
}

let tarjanIndex = 0;
const indices = new Map();
const lowlink = new Map();
const onStack = new Set();
const stack = [];

function strongConnect(node) {
  indices.set(node, tarjanIndex);
  lowlink.set(node, tarjanIndex);
  tarjanIndex++;
  stack.push(node);
  onStack.add(node);
  for (const next of runtimeGraph.get(node) ?? []) {
    if (!runtimeGraph.has(next)) continue;
    if (!indices.has(next)) {
      strongConnect(next);
      lowlink.set(node, Math.min(lowlink.get(node), lowlink.get(next)));
    } else if (onStack.has(next)) {
      lowlink.set(node, Math.min(lowlink.get(node), indices.get(next)));
    }
  }
  if (lowlink.get(node) === indices.get(node)) {
    const scc = [];
    let member;
    do {
      member = stack.pop();
      onStack.delete(member);
      scc.push(member);
    } while (member !== node);
    if (scc.length > 1)
      failures.push(`Runtime circular dependency: ${scc.reverse().join(' <-> ')}`);
    else if ((runtimeGraph.get(node) ?? []).includes(node))
      failures.push(`Runtime circular dependency: ${node} <-> ${node}`);
  }
}

for (const node of runtimeGraph.keys()) {
  if (!indices.has(node)) strongConnect(node);
}

if (failures.length) {
  console.error(failures.join('\n'));
  process.exitCode = 1;
} else console.log('Architecture boundaries passed.');
