import { h, Text, type VNodeChild, type FunctionalComponent } from 'vue';
import { unified, type PluggableList } from 'unified';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import type { Root, Element, RootContent } from 'hast';

type Part = {
  node: Element;
  href?: string;
  src?: string;
  alt?: string;
  checked?: boolean;
  children?: VNodeChild;
};
type MarkdownProps = {
  remarkPlugins?: PluggableList;
  rehypePlugins?: PluggableList;
  allowedElements?: string[];
  unwrapDisallowed?: boolean;
  skipHtml?: boolean;
  components?: Record<string, (props: Part) => VNodeChild>;
  children?: string;
};

function safeUrl(value: unknown) {
  if (typeof value !== 'string') return;
  const separator = value.indexOf(':');
  if (
    separator === -1 ||
    /[/?#]/.test(value.slice(0, separator)) ||
    /^(?:https?|mailto|irc|ircs|xmpp)$/i.test(value.slice(0, separator))
  )
    return value;
}

const Markdown: FunctionalComponent<MarkdownProps> = (props, { slots }) => {
  const source =
    slots
      .default?.()
      .map((node) => (node.type === Text ? node.children : ''))
      .join('') ?? '';
  const processor = unified()
    .use(remarkParse)
    .use(props.remarkPlugins ?? [])
    .use(remarkRehype, { allowDangerousHtml: !props.skipHtml })
    .use(props.rehypePlugins ?? []);
  const tree = processor.runSync(processor.parse(source)) as Root;
  function render(node: RootContent): VNodeChild {
    if (node.type === 'text') return node.value;
    if (node.type !== 'element') return null;
    const tag = node.tagName;
    const parts = node.children.map(render);
    const children = parts.length === 1 ? parts[0] : parts;
    if (props.allowedElements && !props.allowedElements.includes(tag))
      return props.unwrapDisallowed ? children : null;
    const attrs: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(node.properties)) {
      if (
        /^on/i.test(key) ||
        ['innerHTML', 'outerHTML', 'srcdoc', 'style', 'ref', 'key'].includes(key)
      )
        continue;
      attrs[key === 'className' ? 'class' : key] =
        key === 'href' || key === 'src' ? safeUrl(value) : value;
    }
    const component = props.components?.[tag];
    if (component)
      return typeof component === 'function'
        ? component({ ...attrs, node, children })
        : h(component, attrs, () => children);
    return h(tag, attrs, parts);
  }
  return tree.children.map(render);
};
Markdown.inheritAttrs = false;
export default Markdown;
