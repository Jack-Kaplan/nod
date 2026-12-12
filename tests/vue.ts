import { createRenderer, nodeOps, patchProp, nextTick, type VNode } from 'vue';
export { h, Fragment, defineComponent, shallowRef } from 'vue';

export function mountView(container: Element) {
  const document = container.ownerDocument;
  const installed = new Map<string, PropertyDescriptor | undefined>();
  for (const key of [
    'getComputedStyle',
    'SVGElement',
    'Node',
    'Element',
    'HTMLElement',
    'MutationObserver',
    'HTMLInputElement',
    'HTMLButtonElement',
    'CustomEvent',
    'NodeFilter',
    'FocusEvent',
    'EventTarget',
    'DOMRect',
    'HTMLFormElement',
    'HTMLTextAreaElement',
    'HTMLSelectElement',
    'HTMLAnchorElement',
    'HTMLLabelElement',
    'HTMLDivElement',
    'HTMLSpanElement',
  ] as const) {
    if (!document.defaultView || (key in globalThis && key !== 'CustomEvent')) continue;
    installed.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Reflect.set(
      globalThis,
      key,
      key === 'getComputedStyle'
        ? document.defaultView[key].bind(document.defaultView)
        : document.defaultView[key],
    );
  }
  if (typeof ResizeObserver === 'undefined') {
    installed.set('ResizeObserver', undefined);
    Reflect.set(
      globalThis,
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  }
  const { render } = createRenderer<Node, Element>({
    ...nodeOps,
    patchProp,
    createElement(tag, namespace) {
      if (namespace === 'svg') return document.createElementNS('http://www.w3.org/2000/svg', tag);
      return document.createElement(tag);
    },
    createComment: (text) => document.createComment(text),
    createText: (text) => document.createTextNode(text),
    querySelector: (selector) => document.querySelector(selector),
  });
  return {
    render: (node: VNode | null) => render(node, container),
    unmount: () => {
      render(null, container);
      for (const [key, descriptor] of installed)
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
    },
  };
}

export async function act(action: () => unknown) {
  await action();
  await nextTick();
  await new Promise<void>((resolve) => setImmediate(resolve));
  await nextTick();
}
