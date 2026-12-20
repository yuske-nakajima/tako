import {
  IMAGE_BYTES_LIMIT,
  IMAGES_PER_MESSAGE_LIMIT,
  type Image,
  imageMediaTypeSchema,
} from "../shared/rpc-contract.js";
import type { Translate } from "./i18n.js";

/** 画像のファイルを読む。形式か大きさで添えられないものは、読まずに理由を返す。 */
export async function readImages(
  files: File[],
  t: Translate,
): Promise<{ images: Image[]; errors: string[] }> {
  const images: Image[] = [];
  const errors: string[] = [];
  for (const file of files) {
    const mediaType = imageMediaTypeSchema.safeParse(file.type);
    if (!mediaType.success) {
      errors.push(t("image.wrongType", { name: file.name }));
      continue;
    }
    if (file.size > IMAGE_BYTES_LIMIT) {
      errors.push(
        t("image.tooLarge", {
          name: file.name,
          limit: IMAGE_BYTES_LIMIT / 1024 / 1024,
        }),
      );
      continue;
    }
    images.push({ mediaType: mediaType.data, data: await base64Of(file) });
  }
  return { images, errors };
}

function base64Of(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result);
      resolve(url.slice(url.indexOf(",") + 1));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/** current のあとに added を、1 回の発言の上限まで足す。 */
export function appendImages(
  current: Image[],
  added: Image[],
  t: Translate,
): { images: Image[]; errors: string[] } {
  const room = Math.max(IMAGES_PER_MESSAGE_LIMIT - current.length, 0);
  return {
    images: [...current, ...added.slice(0, room)],
    errors:
      added.length > room
        ? [t("image.tooMany", { limit: IMAGES_PER_MESSAGE_LIMIT })]
        : [],
  };
}

/**
 * 画像として添える貼り付けか。表計算などは、文字と描いた画像を一緒に置くので、文字があれば文字のまま貼る。
 * ブラウザーの「画像をコピー」は <img> だけの HTML を、Finder のコピーはファイル名を文字として添えるので、
 * それだけなら文字とはみなさない。
 */
export function isImagePaste(
  data: Pick<DataTransfer, "files" | "getData">,
): boolean {
  const files = [...data.files];
  if (files.length === 0) return false;
  const names = new Set(files.map((file) => file.name));
  const plain = data
    .getData("text/plain")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (plain.some((line) => !names.has(line))) return false;
  const html = data.getData("text/html");
  if (!html) return true;
  const text = new DOMParser().parseFromString(html, "text/html").body
    .textContent;
  return !text?.trim();
}

export function imageSource(image: Image): string {
  return `data:${image.mediaType};base64,${image.data}`;
}
