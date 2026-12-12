import { isVNode, createVNode, Fragment, Teleport, type VNode, type VNodeChild } from 'vue';
export type { JSX } from 'vue/jsx-runtime';
export { Fragment };

type Children = VNodeChild | ((...args: never[]) => VNodeChild);
export function jsx(
  type: VNode['type'],
  props: Record<string, unknown> & { children?: Children },
  key?: PropertyKey,
) {
  const { children, ...attrs } = props;
  if (key !== undefined) attrs.key = key;
  if (type === Fragment || type === Teleport)
    return createVNode(type, attrs, Array.isArray(children) ? children : [children]);
  if (typeof type === 'string' || children == null)
    return createVNode(
      type,
      attrs,
      typeof children === 'boolean' ? null : isVNode(children) ? [children] : children,
    );
  return createVNode(type, attrs, {
    default: typeof children === 'function' ? children : () => children,
  });
}
export { jsx as jsxs, jsx as jsxDEV };
