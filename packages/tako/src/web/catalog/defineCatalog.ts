import type { ReactNode } from "react";
import type { Handlers } from "./fakeServer.js";

/** 部品の 1 つの見本。 */
export interface Story<Args> {
  name: string;
  /** 見本で見てほしいところ。 */
  note?: string;
  /** 部品に渡す値。iframe に送って画面で書き換えるので、関数を含めず JSON で表せる値だけにする。 */
  args: Args;
}

/**
 * 部品 1 つ分の見本。部品の隣の `<部品>.catalog.tsx` で default export すると、カタログに並ぶ。
 */
export interface Catalog<Args = Record<string, unknown>> {
  title: string;
  description?: string;
  render: (args: Args) => ReactNode;
  /** 部品が呼ぶ RPC の操作に答える偽のサーバー。見本を描くたびに作り直す。 */
  server?: (args: Args) => Handlers;
  /** 決まった値から選ぶ項目の候補。書かない項目の入力欄は、値の型から決まる。 */
  choices?: { [Key in keyof Args]?: readonly string[] };
  stories: Story<Args>[];
}

/** 見本の型を部品ごとに確かめたうえで、いろいろな部品の見本を 1 つの配列に並べられる型にする。 */
export function defineCatalog<Args extends object>(
  catalog: Catalog<Args>,
): Catalog {
  return catalog as unknown as Catalog;
}
