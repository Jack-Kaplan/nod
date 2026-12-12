import type { VNodeChild } from 'vue';

declare module 'vue' {
  interface HTMLAttributes {
    onKeydownCapture?: (event: KeyboardEvent) => void;
    onInputCapture?: (event: Event) => void;
    onWheelCapture?: (event: WheelEvent) => void;
    onDropCapture?: (event: DragEvent) => void;
    onPointerdownCapture?: (event: PointerEvent) => void;
    onPointerupCapture?: (event: PointerEvent) => void;
    onPointermoveCapture?: (event: PointerEvent) => void;
    onPointercancelCapture?: (event: PointerEvent) => void;
    onLostpointercapture?: (event: PointerEvent) => void;

    children?: VNodeChild;
  }
  interface SVGAttributes {
    children?: VNodeChild;
  }
  interface ComponentCustomProps {
    children?: VNodeChild;
  }
}

declare module 'vue/jsx-runtime' {
  namespace JSX {
    interface IntrinsicAttributes {
      children?: unknown;
    }
    type ElementType =
      | keyof IntrinsicElements
      | ((...args: never[]) => VNodeChild)
      | (new (...args: never[]) => ElementClass);
  }
}

declare module 'vue' {
  interface AllowedComponentProps {
    id?: string;
    title?: string;
    inputmode?: string;
    autofocus?: boolean | 'true' | 'false';
    onClick?: HTMLAttributes['onClick'];
    onKeydown?: HTMLAttributes['onKeydown'];
  }
}
