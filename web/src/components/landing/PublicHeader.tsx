"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import clsx from "clsx";
import { LifeBuoy, LogIn } from "lucide-react";
import { Wordmark } from "@/components/shared/Wordmark";
import { LanguageSwitcher } from "@/components/shared/LanguageSwitcher";
import { ThemeToggle } from "@/components/shared/ThemeToggle";
import { useTranslation } from "@/components/shared/I18nProvider";

// ---------------------------------------------------------------------------
// The public header keeps the public mark and the same presentation controls
// that are used throughout the app: language and appearance.
//
//     SENTINEL                          Support Center | Login | (globe) | (theme)
//
// The controls stay intentionally short: the landing page already explains the
// system, and visitors still need the two exits that actually leave the public
// surface — Support and Login — plus the two presentation controls that are
// standard across the app. The sections keep their ids so anything on the page
// can still link to them; the header simply does not restate them.
//
// What each control is for:
//
//   Support Center  the only place to go that is not the system itself
//   Login           the way in, and the ONLY entry point — the sign-in form
//                   lives on /login and is never drawn on a public page
//   Globe + code    language, showing the one in use — the same LanguageSwitcher
//                   pill the sign-in screen and the application header carry
//   Theme           light / dark / system in the same pattern used elsewhere
//
// On a 320px screen those four controls plus the wordmark do not fit at full
// length, so "Support Center" shortens to "Support" below `sm`. Both labels are
// written out as separate elements rather than picked in JS, because Tailwind
// cannot see a class name that is assembled at runtime and would generate no CSS
// for the one it never reads.
// ---------------------------------------------------------------------------

const NAV_LINK_CLASS =
  "group relative flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-2 py-2 text-sm font-semibold " +
  "text-slate-200 transition-colors hover:text-white " +
  "focus:outline-none focus-visible:ring-2 focus-visible:ring-green-500/70 sm:px-3";

export function PublicHeader() {
  const { t } = useTranslation();
  const pathname = usePathname();
  const onSupport = pathname?.startsWith("/support") ?? false;

  return (
    <header
      className={clsx(
        "sticky top-0 border-b border-green-500/20 bg-slate-950/80 backdrop-blur-md",
        "supports-[backdrop-filter]:bg-slate-950/60",
      )}
      // Above the fixed backdrop (which occupies 1-3) and above the page's own
      // content, so the bar stays usable while the page scrolls under it.
      style={{ zIndex: 40 }}
    >
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-2 px-3 sm:gap-3 sm:px-6 lg:px-8">
        {/* ── The mark, left ── */}
        <Link
          href="/"
          aria-label={t("site.homeLink")}
          className={clsx(
            "flex shrink-0 items-center rounded-lg px-1 py-1 text-white transition-opacity hover:opacity-80",
            "focus:outline-none focus-visible:ring-2 focus-visible:ring-green-500/70",
          )}
        >
          <Wordmark size="sm" />
        </Link>

        {/* ── The three controls, right ── */}
        <nav
          aria-label={t("site.navLabel")}
          className="flex items-center gap-1 sm:gap-2"
        >
          {/* Support Center */}
          <Link
            href="/support"
            aria-current={onSupport ? "page" : undefined}
            className={clsx(NAV_LINK_CLASS, onSupport && "text-white")}
          >
            {/* The icon is the first thing to go on a narrow screen: three
                controls plus the wordmark is already the whole width of a small
                phone, and the word is what has to survive. */}
            <LifeBuoy
              className="hidden h-4 w-4 shrink-0 text-green-200 dark:text-green-400 sm:inline"
              aria-hidden
            />
            <span className="sm:hidden">{t("site.supportShort")}</span>
            <span className="hidden sm:inline">{t("site.supportCenter")}</span>
            {/* A rule that grows from the left on hover, and stays drawn on the
                page you are on. Cheaper to read than a colour change alone. */}
            <span
              aria-hidden
              className={clsx(
                "pointer-events-none absolute inset-x-2.5 bottom-1 h-px origin-left bg-green-400 transition-transform duration-200",
                onSupport ? "scale-x-100" : "scale-x-0 group-hover:scale-x-100",
              )}
            />
          </Link>

          {/* Login — the way in. Filled, because it is the one thing this header
              is asking anyone to do, and it must not read as a third link. */}
          <Link
            href="/login"
            className={clsx(
              "flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border border-green-500 bg-green-600 px-2.5 py-2 sm:px-4",
              "text-sm font-bold uppercase tracking-[0.08em] text-black transition-all duration-150",
              "hover:-translate-y-px hover:border-green-300 hover:bg-green-400 active:translate-y-0",
              "focus:outline-none focus-visible:ring-2 focus-visible:ring-green-300 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950",
            )}
          >
            <LogIn className="h-4 w-4 shrink-0" aria-hidden />
            {t("site.login")}
          </Link>

          {/* Language. The same pill as the sign-in screen and the application
              header — globe, the code of the language you are currently reading,
              and the menu of all three. A glyph on its own was tried here and
              failed the only test that matters for this control: someone who
              cannot read the page must be able to tell, at a glance, that this
              is what changes it and what it is set to now. */}
          <LanguageSwitcher className="shrink-0" />
          <ThemeToggle variant="compact" className="shrink-0" />
        </nav>
      </div>
    </header>
  );
}
