import { onBeforeUnmount, onMounted } from 'vue'

const EVENT = 'maleo:refresh'

export function requestRefresh(): void {
  window.dispatchEvent(new CustomEvent(EVENT))
}

export function useRefresh(handler: () => void | Promise<void>): void {
  const listener = (): void => {
    void handler()
  }
  onMounted(() => window.addEventListener(EVENT, listener))
  onBeforeUnmount(() => window.removeEventListener(EVENT, listener))
}
