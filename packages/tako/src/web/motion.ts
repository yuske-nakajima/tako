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
