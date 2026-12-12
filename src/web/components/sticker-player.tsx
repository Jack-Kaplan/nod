import { chatText } from '../strings/chat';
import { onMount, onChanges, defineView } from '../lib/view';
import { shallowRef } from 'vue';
import { apiBytes, requestAccountVersion } from '../lib/api';
import { decodeSticker, stickerBytes } from '../lib/sticker';
import { ownedArtifactUrl } from '../lib/attachment-url';
import type { ImagePreview } from './attachment-images';
export const StickerPlayer = defineView(function StickerPlayer(props: {
  item: ImagePreview;
  onError?(): void;
}) {
  const container = shallowRef<HTMLSpanElement | null>(null);
  const frame = shallowRef<HTMLIFrameElement | null>(null);
  const loads = shallowRef(0);
  const visible = shallowRef(false);

  const document = shallowRef('');

  const failed = shallowRef(false);

  const ready = shallowRef(false);

  const fail = shallowRef(props.onError);
  onMount(() => {
    if (!container.value) return;
    const observer = new IntersectionObserver(
      (entries) => {
        visible.value = entries.some((entry) => entry.isIntersecting);
      },
      {
        rootMargin: '100px',
      },
    );
    observer.observe(container.value);
    return () => observer.disconnect();
  });
  onChanges(
    () => [visible.value, props.item.url, props.item.size],
    () => {
      if (!visible.value) return;
      const controller = new AbortController();
      const accountVersion = requestAccountVersion();
      const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
      let animation: Record<string, unknown> | undefined;
      let initialized = false;
      let rendered = false;
      const send = () =>
        frame.value?.contentWindow?.postMessage(
          {
            type: 'nod:sticker:play',
            play: !motion.matches && !window.document.hidden,
          },
          '*',
        );
      const receive = (event: MessageEvent) => {
        if (controller.signal.aborted || event.source !== frame.value?.contentWindow) return;
        if (event.data === 'nod:sticker:ready' && !initialized && animation) {
          initialized = true;
          frame.value.contentWindow?.postMessage(
            {
              type: 'nod:sticker:init',
              animation,
              play: !motion.matches && !window.document.hidden,
            },
            '*',
          );
        } else if (event.data === 'nod:sticker:rendered') {
          rendered = true;
          ready.value = true;
        } else if (event.data === 'nod:sticker:error') unavailable();
      };
      const unavailable = () => {
        if (controller.signal.aborted) return;
        controller.abort();
        failed.value = true;
        ready.value = false;
        fail.value?.();
      };
      ready.value = false;
      failed.value = false;
      window.addEventListener('message', receive);
      window.document.addEventListener('visibilitychange', send);
      motion.addEventListener('change', send);
      void (async () => {
        if (!ownedArtifactUrl(props.item.url) || props.item.size > stickerBytes)
          throw new Error(chatText.stickerPreviewUnavailable2);
        const [bytes, player] = await Promise.all([
          apiBytes(props.item.url, stickerBytes, {
            signal: controller.signal,
            redirect: 'error',
          }),
          import('lottie-web/build/player/lottie_light_canvas.min.js?raw'),
        ]);
        animation = await decodeSticker(bytes, controller.signal);
        controller.signal.throwIfAborted();
        if (accountVersion !== requestAccountVersion()) return;
        const code = player.default.replace(/<\/script/gi, '<\\/script');
        loads.value = 0;
        document.value = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><meta name="referrer" content="no-referrer"><style>html,body,#sticker{margin:0;width:100%;height:100%;overflow:hidden}canvas{display:block}</style><div id="sticker"></div><script>${code}</script><script>let animation;addEventListener('message',event=>{if(event.source!==parent)return;const data=event.data;if(data?.type==='nod:sticker:init'&&!animation){try{animation=lottie.loadAnimation({container:document.getElementById('sticker'),renderer:'canvas',loop:true,autoplay:false,animationData:data.animation,rendererSettings:{clearCanvas:true,preserveAspectRatio:'xMidYMid meet'}});animation.addEventListener('data_failed',()=>parent.postMessage('nod:sticker:error','*'));animation.addEventListener('error',()=>parent.postMessage('nod:sticker:error','*'));animation.addEventListener('DOMLoaded',()=>{animation.goToAndStop(0,true);if(data.play)animation.play();parent.postMessage('nod:sticker:rendered','*')})}catch{parent.postMessage('nod:sticker:error','*')}}else if(data?.type==='nod:sticker:play'&&animation){data.play?animation.play():animation.pause()}});parent.postMessage('nod:sticker:ready','*')</script>`;
      })().catch(unavailable);
      const timeout = window.setTimeout(() => {
        if (!rendered) unavailable();
      }, 10_000);
      return () => {
        controller.abort();
        window.clearTimeout(timeout);
        window.removeEventListener('message', receive);
        window.document.removeEventListener('visibilitychange', send);
        motion.removeEventListener('change', send);
        document.value = '';
      };
    },
  );
  return () => {
    fail.value = props.onError;
    if (!ownedArtifactUrl(props.item.url)) return null;
    return (
      <span class="sticker-player" ref={container} data-sticker-ready={ready.value || undefined}>
        {visible.value && document.value && !failed.value && (
          <iframe
            ref={frame}
            srcdoc={document.value}
            sandbox="allow-scripts"
            referrerpolicy="no-referrer"
            title={chatText.animatedSticker}
            tabindex={-1}
            aria-hidden="true"
            onLoad={() => {
              if (++loads.value > 1) {
                failed.value = true;
                ready.value = false;
                fail.value?.();
              }
            }}
          />
        )}
        {!ready.value && (
          <span class="sticker-player-status">
            {failed.value ? chatText.stickerPreviewUnavailable : chatText.sticker}
          </span>
        )}
      </span>
    );
  };
});
