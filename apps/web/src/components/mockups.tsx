/** Device and print frames used to present every design as the patient will see it. */

export function PhoneFrame({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`relative rounded-[2.2rem] bg-stone-900 p-2.5 shadow-2xl shadow-stone-900/30 ring-1 ring-stone-700 ${className}`}>
      <div className="absolute left-1/2 top-3.5 z-10 h-4 w-20 -translate-x-1/2 rounded-full bg-stone-900" />
      <div className="overflow-hidden rounded-[1.7rem] bg-white">{children}</div>
    </div>
  );
}

export function InstagramChrome({ name, children, caption }: { name: string; children: React.ReactNode; caption?: string }) {
  return (
    <div className="text-[11px] text-stone-800">
      <div className="flex items-center gap-2 px-3 pb-2 pt-7">
        <span className="h-6 w-6 rounded-full bg-gradient-to-tr from-amber-400 via-rose-500 to-violet-600 p-[2px]">
          <span className="block h-full w-full rounded-full bg-white" />
        </span>
        <span className="font-semibold">{name}</span>
      </div>
      {children}
      <div className="flex gap-3 px-3 py-2 text-base">♡ <span>💬</span> <span>↗</span></div>
      {caption && <p className="line-clamp-2 px-3 pb-3 leading-snug">{caption}</p>}
    </div>
  );
}

export function TvFrame({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`${className}`}>
      <div className="rounded-xl bg-stone-900 p-2 shadow-2xl shadow-stone-900/30">
        <div className="aspect-video overflow-hidden rounded-md bg-white">{children}</div>
      </div>
      <div className="mx-auto h-3 w-16 bg-stone-800" />
      <div className="mx-auto h-1.5 w-32 rounded-full bg-stone-700" />
    </div>
  );
}

export function PaperFrame({ children, className = "", label = "A5" }: { children: React.ReactNode; className?: string; label?: string }) {
  return (
    <div className={`relative ${className}`}>
      <div className="absolute -right-2 top-2 h-full w-full rotate-2 rounded-sm bg-white/70 shadow-md" />
      <div className="relative aspect-[148/210] overflow-hidden rounded-sm bg-white shadow-xl ring-1 ring-stone-200">{children}</div>
      <span className="absolute -top-2 left-3 rounded bg-stone-900 px-1.5 py-0.5 text-[9px] font-semibold tracking-wide text-white">{label}</span>
    </div>
  );
}

export function EmailFrame({ children, subject, from, className = "" }: { children: React.ReactNode; subject: string; from: string; className?: string }) {
  return (
    <div className={`overflow-hidden rounded-xl bg-white shadow-xl ring-1 ring-stone-200 ${className}`}>
      <div className="flex items-center gap-1.5 border-b border-stone-100 bg-stone-50 px-3 py-2">
        <span className="h-2.5 w-2.5 rounded-full bg-rose-400" />
        <span className="h-2.5 w-2.5 rounded-full bg-amber-400" />
        <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
      </div>
      <div className="border-b border-stone-100 px-4 py-2 text-[11px]">
        <p className="font-semibold text-stone-900">{subject}</p>
        <p className="text-stone-500">{from}</p>
      </div>
      {children}
    </div>
  );
}

/** A rendered SVG/PNG design shown inside its frame. */
export function DesignImage({ src, alt, className = "" }: { src: string; alt: string; className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={alt} loading="lazy" className={`block h-full w-full object-cover ${className}`} />;
}
