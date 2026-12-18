export function Avatar({ url, name, size = 64 }: { url: string | null; name: string; size?: number }) {
  return url
    ? <img src={url} alt="" width={size} height={size} className="rounded-full border border-border object-cover" style={{ width: size, height: size }} />
    : <div className="grid place-items-center rounded-full bg-muted font-semibold text-muted-foreground" style={{ width: size, height: size, fontSize: size / 2.5 }}>
        {name.slice(0, 1).toUpperCase()}</div>;
}
