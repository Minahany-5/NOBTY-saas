import Link from "next/link";

export default function NotFound() {
  return (
    <div className="mx-auto grid min-h-dvh max-w-md place-items-center px-4 text-center">
      <div>
        <p className="text-6xl font-bold tracking-tight" style={{ color: "var(--brand)" }}>
          404
        </p>
        <h1 className="mt-2 text-lg font-semibold">Page not found</h1>
        <p className="mt-1 text-sm muted">The page you are looking for moved or never existed.</p>
        <div className="mt-5 flex justify-center gap-2">
          <Link href="/" className="btn btn-primary">
            Home
          </Link>
          <Link href="/dashboard" className="btn btn-secondary">
            Dashboard
          </Link>
        </div>
      </div>
    </div>
  );
}
