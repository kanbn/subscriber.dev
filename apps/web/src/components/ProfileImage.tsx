import Image from "next/image";
import { useState } from "react";

export function ProfileImage({
  image,
  email,
  size,
}: {
  image?: string | null;
  email: string;
  size: number;
}) {
  const [failed, setFailed] = useState<string>();
  return (
    <span
      aria-hidden
      className="grid shrink-0 place-items-center overflow-hidden rounded-full bg-border font-semibold"
      style={{ width: size, height: size, fontSize: size / 2 }}
    >
      {image && image !== failed && /^(https?:\/\/|blob:)/i.test(image) ? (
        <Image
          alt=""
          referrerPolicy="no-referrer"
          unoptimized
          src={image}
          width={size}
          height={size}
          className="size-full object-cover"
          onError={() => setFailed(image)}
        />
      ) : (
        email.slice(0, 1).toUpperCase()
      )}
    </span>
  );
}
