import {
  type DurationName,
  type EasingName,
  motion,
} from "@yuske-nakajima/tako-plugin-kit";
import {
  animate,
  cubicBezier,
  type EasingFunction,
  stagger,
  svg,
} from "animejs";

/** 止めるときに呼ぶ。 */
export type Stop = () => void;

const noop: Stop = () => {};

export function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function ease(name: EasingName): EasingFunction {
  const [x1, y1, x2, y2] = motion.easing[name];
  return cubicBezier(x1, y1, x2, y2);
}

function duration(name: DurationName): number {
  return motion.duration[name];
}

function parts(mark: Element) {
  return {
    head: mark.querySelector("circle"),
    legs: Array.from(mark.querySelectorAll("path")),
  };
}

/** 起動時に、頭が現れてから足が伸びる。 */
export function playStartup(mark: Element, reduced: boolean): Stop {
  if (reduced) return noop;
  const { head, legs } = parts(mark);
  const animations = [
    animate(head ?? [], {
      scale: [0.6, 1],
      opacity: [0, 1],
      duration: duration("long"),
      ease: ease("enter"),
    }),
    // 止めたときに描き終えた形へ戻るよう、描き終えた状態で作る
    animate(svg.createDrawable(legs, 0, 1), {
      draw: ["0 0", "0 1"],
      duration: duration("long"),
      delay: stagger(duration("short") / 2, { start: duration("medium") }),
      ease: ease("standard"),
    }),
  ];
  return () => {
    for (const animation of animations) animation.revert();
  };
}

/** 応答を待つ間、足がゆっくり揺れる。動きを減らす設定では揺らさない。 */
export function playWaiting(mark: Element, reduced: boolean): Stop {
  if (reduced) return noop;
  const { legs } = parts(mark);
  const animation = animate(legs, {
    rotate: [-8, 8],
    duration: duration("loop") / 2,
    delay: stagger(duration("short")),
    ease: ease("standard"),
    loop: true,
    alternate: true,
  });
  return () => animation.revert();
}

/** アイコンの線を、端から描き直す。 */
export function playDraw(icon: Element, reduced: boolean): Stop {
  if (reduced) return noop;
  const lines = icon.querySelectorAll("path, rect, circle, ellipse");
  // 止めたときに描き終えた形へ戻るよう、描き終えた状態で作る
  const animation = animate(svg.createDrawable(Array.from(lines), 0, 1), {
    draw: ["0 0", "0 1"],
    duration: duration("long"),
    ease: ease("standard"),
  });
  return () => animation.revert();
}

/** 実行している間、時計の長い針と短い針が回り続ける。 */
export function playClock(clock: Element, reduced: boolean): Stop {
  if (reduced) return noop;
  const turn = (hand: string, time: number) =>
    animate(clock.querySelectorAll(hand), {
      rotate: 360,
      duration: time,
      ease: "linear",
      loop: true,
    });
  const animations = [
    turn(".clock-minute", duration("loop") / 2),
    turn(".clock-hour", duration("loop") * 2),
  ];
  return () => {
    for (const animation of animations) animation.revert();
  };
}

/** 滑っている途中の要素の止め方。 */
const sliding = new WeakMap<Element, Stop>();

/** 滑っている途中なら、元の位置に戻して止める。 */
export function stopSlide(element: Element): void {
  sliding.get(element)?.();
  sliding.delete(element);
}

/** ずれた位置から元の位置へ、横に滑って戻る。 */
export function playSlide(
  element: Element,
  from: number,
  reduced: boolean,
): Stop {
  // 途中の位置を元の位置として覚えさせない
  stopSlide(element);
  if (reduced || from === 0) return noop;
  const animation = animate(element, {
    translateX: [from, 0],
    duration: duration("short"),
    ease: ease("standard"),
    onComplete: () => stopSlide(element),
  });
  sliding.set(element, () => animation.revert());
  return () => stopSlide(element);
}

/** 注目させたいときに、一度だけ弾む。 */
export function playHighlight(mark: Element, reduced: boolean): Stop {
  if (reduced) return noop;
  const animation = animate(mark, {
    scale: [1, 1.15, 1],
    duration: duration("medium") * 2,
    ease: ease("standard"),
  });
  return () => animation.revert();
}
