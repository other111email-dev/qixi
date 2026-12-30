/** A person's picture, or their first letter where there is none, or it can't be had (Qixi Q0291). */
import { sameSitePicture } from "@zhinu/core";
import { useState } from "react";

export function Face({ name, picture, large }: { name: string; picture?: string | undefined; large?: boolean }) {
  const [bad, setBad] = useState<string>(), src = sameSitePicture(picture), c = `face${large ? " large" : ""}`;
  return src && src !== bad ? <img className={c} src={src} alt="" onError={() => setBad(src)} /> : <span className={c} aria-hidden="true">{([...name.trim()][0] ?? "?").toUpperCase()}</span>;
}
