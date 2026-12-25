import Link from "next/link";
import type { ReactNode } from "react";
import { LocalizedText } from "@/components/i18n/LocalizedText";

export const metadata = {
  title: "Social task marketplace",
  description:
    "AL Task brings workers and advertisers together with clear social task workflows, campaign tools and human-reviewed submissions.",
};

function CheckItem({ children }: { children: ReactNode }) {
  return (
    <li className="flex items-start gap-3 text-sm leading-6 text-slate-600">
      <span
        aria-hidden="true"
        className="mt-1 grid size-5 shrink-0 place-items-center rounded-full bg-emerald-50 text-xs font-bold text-emerald-700 ring-1 ring-emerald-100"
      >
        ✓
      </span>
      <span>{children}</span>
    </li>
  );
}

export default function Home() {
  return (
    <main id="main-content" className="overflow-hidden bg-[#f7f8fc] text-slate-950">
      <header className="border-b border-slate-200/80 bg-white/90">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-4 sm:px-6 lg:px-8">
          <Link href="/" aria-label="AL Task home" className="inline-flex shrink-0 items-center gap-2.5 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2">
            <span aria-hidden="true" className="grid size-10 place-items-center rounded-xl bg-slate-950 text-sm font-black tracking-tight text-white shadow-sm">
              AL
            </span>
            <span className="text-base font-bold tracking-tight text-slate-950">AL Task</span>
          </Link>

          <nav aria-label="Main navigation" className="hidden items-center gap-7 text-sm font-medium text-slate-600 lg:flex">
            <Link href="#how-it-works" className="transition-colors hover:text-indigo-700">
              <LocalizedText id="homeNavHow" />
            </Link>
            <Link href="#workers" className="transition-colors hover:text-indigo-700">
              <LocalizedText id="homeNavWorkers" />
            </Link>
            <Link href="#advertisers" className="transition-colors hover:text-indigo-700">
              <LocalizedText id="homeNavAdvertisers" />
            </Link>
          </nav>

          <div className="flex shrink-0 items-center gap-2">
            <Link href="/login" className="inline-flex min-h-10 items-center justify-center rounded-xl px-3 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-950 sm:px-4">
              <LocalizedText id="homeSignIn" />
            </Link>
            <Link href="/signup" className="inline-flex min-h-10 items-center justify-center rounded-xl bg-indigo-600 px-3.5 text-sm font-semibold text-white shadow-sm transition-all hover:-translate-y-0.5 hover:bg-indigo-700 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2 sm:px-4">
              <LocalizedText id="homePrimaryCta" />
            </Link>
          </div>
        </div>
      </header>

      <section className="relative isolate">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
          <div className="absolute -top-48 left-[42%] h-[28rem] w-[28rem] rounded-full bg-indigo-200/35 blur-3xl" />
          <div className="absolute right-[-12rem] top-44 h-[24rem] w-[24rem] rounded-full bg-cyan-100/60 blur-3xl" />
        </div>
        <div className="mx-auto grid max-w-7xl items-center gap-14 px-4 py-16 sm:px-6 sm:py-20 lg:grid-cols-[1.02fr_0.98fr] lg:gap-16 lg:px-8 lg:py-24">
          <div className="max-w-2xl">
            <p className="inline-flex items-center gap-2 rounded-full border border-indigo-100 bg-white/80 px-3.5 py-2 text-xs font-semibold tracking-wide text-indigo-700 shadow-sm">
              <span aria-hidden="true" className="size-1.5 rounded-full bg-emerald-500" />
              <LocalizedText id="homeEyebrow" />
            </p>
            <h1 className="mt-6 max-w-2xl text-4xl font-semibold leading-[1.08] tracking-[-0.045em] text-slate-950 sm:text-5xl lg:text-[3.65rem]">
              <LocalizedText id="homeHeadline" />
            </h1>
            <p className="mt-6 max-w-xl text-base leading-7 text-slate-600 sm:text-lg sm:leading-8">
              <LocalizedText id="homeIntro" />
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link href="/signup" className="inline-flex min-h-12 items-center justify-center rounded-xl bg-indigo-600 px-5 text-sm font-semibold text-white shadow-lg shadow-indigo-600/15 transition-all hover:-translate-y-0.5 hover:bg-indigo-700 hover:shadow-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2">
                <LocalizedText id="homePrimaryCta" />
                <span aria-hidden="true" className="ml-2 text-base">↗</span>
              </Link>
              <Link href="#how-it-works" className="inline-flex min-h-12 items-center justify-center rounded-xl border border-slate-300 bg-white/80 px-5 text-sm font-semibold text-slate-700 transition-colors hover:border-slate-400 hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2">
                <LocalizedText id="homeSecondaryCta" />
              </Link>
            </div>
            <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-medium text-slate-500">
              <span className="inline-flex items-center gap-2"><span aria-hidden="true" className="size-1.5 rounded-full bg-emerald-500" /><LocalizedText id="homeTrustNoteOne" /></span>
              <span className="inline-flex items-center gap-2"><span aria-hidden="true" className="size-1.5 rounded-full bg-indigo-500" /><LocalizedText id="homeTrustNoteTwo" /></span>
            </div>
          </div>

          <div role="group" aria-label="Illustrative task workflow" className="relative mx-auto w-full max-w-xl">
            <div aria-hidden="true" className="absolute -inset-5 -z-10 rounded-[2.5rem] bg-gradient-to-br from-indigo-200/60 via-white to-cyan-100/70 blur-xl" />
            <div className="rounded-[1.75rem] border border-slate-200/90 bg-white p-5 shadow-[0_28px_90px_-38px_rgba(15,23,42,0.35)] sm:p-7">
              <div className="flex items-center justify-between gap-4 border-b border-slate-100 pb-5">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-indigo-600">
                    <LocalizedText id="homePreviewEyebrow" />
                  </p>
                  <h2 className="mt-1.5 text-lg font-semibold tracking-tight text-slate-950">
                    <LocalizedText id="homePreviewTitle" />
                  </h2>
                </div>
                <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-slate-950 text-sm font-black text-white">AL</span>
              </div>

              <div className="mt-5 space-y-3">
                <div className="flex items-center gap-4 rounded-2xl border border-slate-200 bg-slate-50/80 p-4">
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-indigo-100 text-sm font-bold text-indigo-700">01</span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900"><LocalizedText id="homePreviewTaskTitle" /></p>
                    <p className="mt-1 text-xs leading-5 text-slate-500"><LocalizedText id="homePreviewTaskDescription" /></p>
                  </div>
                  <span aria-hidden="true" className="ml-auto text-lg text-slate-400">↗</span>
                </div>
                <div className="flex items-center gap-4 rounded-2xl border border-slate-200 bg-slate-50/80 p-4">
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-cyan-100 text-sm font-bold text-cyan-800">02</span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900"><LocalizedText id="homePreviewProofTitle" /></p>
                    <p className="mt-1 text-xs leading-5 text-slate-500"><LocalizedText id="homePreviewProofDescription" /></p>
                  </div>
                  <span aria-hidden="true" className="ml-auto text-lg text-slate-400">↗</span>
                </div>
                <div className="flex items-center gap-4 rounded-2xl border border-slate-200 bg-slate-50/80 p-4">
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-emerald-100 text-sm font-bold text-emerald-700">03</span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900"><LocalizedText id="homePreviewProgressTitle" /></p>
                    <p className="mt-1 text-xs leading-5 text-slate-500"><LocalizedText id="homePreviewProgressDescription" /></p>
                  </div>
                  <span aria-hidden="true" className="ml-auto text-lg text-slate-400">↗</span>
                </div>
              </div>

              <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-950 px-4 py-3.5 text-white">
                <span className="text-xs font-medium text-slate-300"><LocalizedText id="homePreviewFootnote" /></span>
                <span className="rounded-lg bg-white/10 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-indigo-100">AL Task</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="border-y border-slate-200/80 bg-white py-16 sm:py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-indigo-600"><LocalizedText id="homePathsEyebrow" /></p>
            <h2 className="mt-3 text-3xl font-semibold tracking-tight text-slate-950 sm:text-4xl"><LocalizedText id="homePathsTitle" /></h2>
          </div>
          <div className="mt-9 grid gap-5 lg:grid-cols-2">
            <article id="workers" className="scroll-mt-8 rounded-[1.5rem] border border-slate-200 bg-[#f8f9ff] p-6 sm:p-8">
              <div className="flex items-start justify-between gap-4">
                <div className="grid size-12 place-items-center rounded-2xl bg-indigo-100 text-lg font-bold text-indigo-700">W</div>
                <span className="rounded-full border border-indigo-100 bg-white px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-indigo-700">Worker</span>
              </div>
              <h3 className="mt-6 text-2xl font-semibold tracking-tight text-slate-950"><LocalizedText id="homeWorkerTitle" /></h3>
              <p className="mt-3 max-w-lg text-sm leading-7 text-slate-600"><LocalizedText id="homeWorkerDescription" /></p>
              <ul className="mt-6 space-y-3">
                <CheckItem><LocalizedText id="homeWorkerPointOne" /></CheckItem>
                <CheckItem><LocalizedText id="homeWorkerPointTwo" /></CheckItem>
                <CheckItem><LocalizedText id="homeWorkerPointThree" /></CheckItem>
              </ul>
              <Link href="/signup" className="mt-8 inline-flex min-h-11 items-center gap-2 rounded-xl border border-indigo-200 bg-white px-4 text-sm font-semibold text-indigo-700 transition-all hover:-translate-y-0.5 hover:border-indigo-300 hover:bg-indigo-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2">
                <LocalizedText id="homeWorkerCta" /><span aria-hidden="true">→</span>
              </Link>
            </article>

            <article id="advertisers" className="scroll-mt-8 rounded-[1.5rem] border border-slate-200 bg-[#f7fbfc] p-6 sm:p-8">
              <div className="flex items-start justify-between gap-4">
                <div className="grid size-12 place-items-center rounded-2xl bg-cyan-100 text-lg font-bold text-cyan-800">A</div>
                <span className="rounded-full border border-cyan-100 bg-white px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-cyan-800">Advertiser</span>
              </div>
              <h3 className="mt-6 text-2xl font-semibold tracking-tight text-slate-950"><LocalizedText id="homeAdvertiserTitle" /></h3>
              <p className="mt-3 max-w-lg text-sm leading-7 text-slate-600"><LocalizedText id="homeAdvertiserDescription" /></p>
              <ul className="mt-6 space-y-3">
                <CheckItem><LocalizedText id="homeAdvertiserPointOne" /></CheckItem>
                <CheckItem><LocalizedText id="homeAdvertiserPointTwo" /></CheckItem>
                <CheckItem><LocalizedText id="homeAdvertiserPointThree" /></CheckItem>
              </ul>
              <Link href="/signup" className="mt-8 inline-flex min-h-11 items-center gap-2 rounded-xl border border-cyan-200 bg-white px-4 text-sm font-semibold text-cyan-800 transition-all hover:-translate-y-0.5 hover:border-cyan-300 hover:bg-cyan-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-700 focus-visible:ring-offset-2">
                <LocalizedText id="homeAdvertiserCta" /><span aria-hidden="true">→</span>
              </Link>
            </article>
          </div>
        </div>
      </section>

      <section id="how-it-works" className="scroll-mt-8 bg-[#f7f8fc] py-16 sm:py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-2xl text-center">
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-indigo-600"><LocalizedText id="homeHowEyebrow" /></p>
            <h2 className="mt-3 text-3xl font-semibold tracking-tight text-slate-950 sm:text-4xl"><LocalizedText id="homeHowTitle" /></h2>
          </div>
          <div className="mt-10 grid gap-4 md:grid-cols-3">
            <article className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <span className="text-xs font-bold tracking-widest text-indigo-600">01 / START</span>
              <h3 className="mt-5 text-lg font-semibold text-slate-950"><LocalizedText id="homeStepOneTitle" /></h3>
              <p className="mt-2 text-sm leading-6 text-slate-600"><LocalizedText id="homeStepOneDescription" /></p>
            </article>
            <article className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <span className="text-xs font-bold tracking-widest text-indigo-600">02 / PARTICIPATE</span>
              <h3 className="mt-5 text-lg font-semibold text-slate-950"><LocalizedText id="homeStepTwoTitle" /></h3>
              <p className="mt-2 text-sm leading-6 text-slate-600"><LocalizedText id="homeStepTwoDescription" /></p>
            </article>
            <article className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <span className="text-xs font-bold tracking-widest text-indigo-600">03 / FOLLOW UP</span>
              <h3 className="mt-5 text-lg font-semibold text-slate-950"><LocalizedText id="homeStepThreeTitle" /></h3>
              <p className="mt-2 text-sm leading-6 text-slate-600"><LocalizedText id="homeStepThreeDescription" /></p>
            </article>
          </div>
        </div>
      </section>

      <section className="border-t border-slate-200 bg-white py-16 sm:py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-indigo-600"><LocalizedText id="homeTrustEyebrow" /></p>
            <h2 className="mt-3 text-3xl font-semibold tracking-tight text-slate-950 sm:text-4xl"><LocalizedText id="homeTrustTitle" /></h2>
          </div>
          <div className="mt-9 grid gap-4 md:grid-cols-3">
            <article className="rounded-2xl border border-slate-200 p-6">
              <span className="grid size-10 place-items-center rounded-xl bg-indigo-50 text-lg text-indigo-700" aria-hidden="true">◎</span>
              <h3 className="mt-4 text-base font-semibold text-slate-950"><LocalizedText id="homeTrustOneTitle" /></h3>
              <p className="mt-2 text-sm leading-6 text-slate-600"><LocalizedText id="homeTrustOneDescription" /></p>
            </article>
            <article className="rounded-2xl border border-slate-200 p-6">
              <span className="grid size-10 place-items-center rounded-xl bg-cyan-50 text-lg text-cyan-800" aria-hidden="true">◇</span>
              <h3 className="mt-4 text-base font-semibold text-slate-950"><LocalizedText id="homeTrustTwoTitle" /></h3>
              <p className="mt-2 text-sm leading-6 text-slate-600"><LocalizedText id="homeTrustTwoDescription" /></p>
            </article>
            <article className="rounded-2xl border border-slate-200 p-6">
              <span className="grid size-10 place-items-center rounded-xl bg-emerald-50 text-lg text-emerald-700" aria-hidden="true">✓</span>
              <h3 className="mt-4 text-base font-semibold text-slate-950"><LocalizedText id="homeTrustThreeTitle" /></h3>
              <p className="mt-2 text-sm leading-6 text-slate-600"><LocalizedText id="homeTrustThreeDescription" /></p>
            </article>
          </div>
        </div>
      </section>

      <section className="px-4 py-14 sm:px-6 sm:py-20 lg:px-8">
        <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-7 rounded-[1.75rem] bg-slate-950 px-6 py-10 text-white shadow-xl shadow-slate-900/10 sm:px-10 lg:flex-row lg:items-center lg:px-12 lg:py-12">
          <div className="max-w-2xl">
            <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl"><LocalizedText id="homeClosingTitle" /></h2>
            <p className="mt-3 text-sm leading-7 text-slate-300 sm:text-base"><LocalizedText id="homeClosingDescription" /></p>
          </div>
          <Link href="/signup" className="inline-flex min-h-12 shrink-0 items-center justify-center rounded-xl bg-white px-5 text-sm font-semibold text-slate-950 transition-all hover:-translate-y-0.5 hover:bg-indigo-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950">
            <LocalizedText id="homeClosingCta" /><span aria-hidden="true" className="ml-2">↗</span>
          </Link>
        </div>
      </section>
    </main>
  );
}
