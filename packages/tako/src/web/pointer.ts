/**
 * ポインターを要素に掴ませる。押されていないポインターの id では
 * `setPointerCapture` が NotFoundError を投げるが、掴めなくてもドラッグは続けられる。
 */
export function capturePointer(element: Element, pointerId: number): void {
  try {
    element.setPointerCapture?.(pointerId);
  } catch {
    // 掴めないときは、要素の上にある間だけ動きを受ける
  }
}
