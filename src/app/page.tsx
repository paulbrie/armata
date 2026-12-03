import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";

export default function HomePage() {
  return (
    <section className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center gap-6 px-6 py-16">
      <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">Armata</h1>
      <p className="text-lg text-muted-foreground">
        Watch Claude command a side in Armata: the game runs in a frame, and every order the AI gives shows up beside it.
      </p>
      <div className="flex flex-wrap gap-3">
        <Link href="/login" className={buttonVariants({ size: "lg" })}>
          Sign in
        </Link>
        <Link href="/play" className={buttonVariants({ size: "lg", variant: "outline" })}>
          Play
        </Link>
      </div>
    </section>
  );
}
