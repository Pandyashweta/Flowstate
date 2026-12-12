import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AnimatePresence,
  MotionConfig,
  motion,
  useMotionValueEvent,
  useScroll,
} from 'motion/react';
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Download,
  GitBranch,
  Home,
  Menu,
  Sparkles,
  X,
} from 'lucide-react';
import { BLOG_CATEGORIES, BLOG_POSTS, BlogCategory } from './blogData';
import { BlogArchiveView, BlogArticleView, BlogEditorialImage } from './BlogViews';
import { ContactView } from './ContactView';
import { Footer } from './Footer';
import {
  ARIXO_EASE,
  ARIXO_SNAPPY_SPRING,
  MaskedHeadlineLine,
  ScrollReveal,
} from './MotionPrimitives';

interface PublicWebsiteProps {
  onSignIn: () => void;
  onRegister: () => void;
  onOpenWaitlist: () => void;
  onInstallPwa: () => void;
  canInstall: boolean;
}

type PublicSubPage =
  | { view: 'home' }
  | { view: 'blog' }
  | { view: 'blog-post'; slug: string }
  | { view: 'contact' };

interface TestimonialStory {
  id: string;
  name: string;
  role: string;
  quote: string;
  videoImage?: string;
  videoAlt?: string;
}

const TESTIMONIAL_COLUMNS: TestimonialStory[][] = [
  [
    {
      id: 't1',
      name: 'Ryan Choi',
      role: 'Head of Operations · Northstar Cloud',
      quote:
        'I used to split my attention between leading incident calls and typing tickets afterward - and ended up doing both badly. Now I stay present and walk out with grounded workflows and clear owners.',
    },
    {
      id: 't2',
      name: 'Marcus Kim',
      role: 'VP of Engineering · Kestrel Systems',
      quote:
        'We did not realize how much operational context we were losing until we moved our runbooks into Flowstate. Half our decisions used to vanish in chat threads. Now every workflow ends with verified citations and clear ownership.',
    },
    {
      id: 't3',
      name: 'Daniel Foster',
      role: 'Co-founder & COO · Veridian',
      quote:
        'Before Flowstate, our operations reviews were a black box. Decisions happened verbally, nobody documented them, and two weeks later everything got relitigated. Now we run the command, approve the gate, and move on.',
      videoImage: '/src/assets/images/waitlist_avatar_director_1795775956413.jpg',
      videoAlt: 'Daniel Foster, Co-founder and COO at Veridian',
    },
  ],
  [
    {
      id: 't4',
      name: 'Sarah Reeves',
      role: 'Security Lead · Meridian Bio',
      quote:
        'We used to end every audit prep with messy spreadsheets and ten Slack pings asking who approved what. With Flowstate, every Owner sign-off and runbook citation exports cleanly to CSV and JSON in seconds.',
    },
    {
      id: 't5',
      name: 'Ananya Rao',
      role: 'VP of Operations · Helios Logistics',
      quote:
        'Having one account that separates my private Personal workspace from our multi-department Organization workspace changed how our leadership runs daily operations.',
      videoImage: '/src/assets/images/waitlist_avatar_founder_1795775960980.jpg',
      videoAlt: 'Ananya Rao, VP of Operations at Helios Logistics',
    },
    {
      id: 't6',
      name: 'Tom Okafor',
      role: 'Staff Platform Lead · Vanguard Core',
      quote:
        'Zero fake demo clutter when we launched our organization. We created our own departments, uploaded four PDF playbooks, and executed our first governed voice workflow inside five minutes.',
    },
  ],
  [
    {
      id: 't7',
      name: 'Nadia Petrov',
      role: 'Director of IT · Linden Labs',
      quote:
        'Stand-ups, vendor reviews, access audits - every single one gets the same treatment. Voice capture, runbook grounding, Owner approval, exportable receipt. It saves us hours every week.',
    },
    {
      id: 't8',
      name: 'Mei Lin',
      role: 'Principal Systems Designer · Crestline',
      quote:
        'Our distributed team used to constantly ask what policy applied or who owned the next step. Now everyone sees the exact cited runbook, task owners, and approval trail immediately.',
      videoImage: '/src/assets/images/waitlist_avatar_designer_1795775956238.jpg',
      videoAlt: 'Mei Lin, Principal Systems Designer at Crestline',
    },
    {
      id: 't9',
      name: 'Marcus Cole',
      role: 'Staff Engineer · Nordik Systems',
      quote:
        'Installing Flowstate directly through the browser gave our ops leads instant voice command access across desktop and mobile without waiting on IT installers.',
    },
  ],
];

const EXTRA_TESTIMONIALS: TestimonialStory[] = [
  {
    id: 't10',
    name: 'James Torres',
    role: 'Head of Product Ops · Aerohive',
    quote:
      'Our async teammates across three time zones no longer ask what they missed. They get the structured workflow, cited playbooks, and approval state within seconds.',
  },
  {
    id: 't11',
    name: 'Elena Morales',
    role: 'Operations Manager · Velvora',
    quote:
      'Every sensitive action pauses cleanly in the Approvals Queue. We get the speed of AI orchestration with the rigor of human governance.',
  },
  {
    id: 't12',
    name: 'Hannah Lindqvist',
    role: 'Chief of Staff · Lume Studio',
    quote:
      'Cleanest operational software we have adopted all year. No clutter, strict role isolation, and real CSV and JSON audit exports.',
  },
];

const FAQ_ITEMS = [
  {
    q: 'Can I use both Personal and Organization workspaces under one account?',
    a: 'Yes - one account lets you keep a private Personal workspace while creating or joining multiple Organization workspaces with user-created departments and strict tenant isolation.',
  },
  {
    q: 'How does Flowstate ground workflows in my internal policies?',
    a: 'Upload PDF, DOCX, or TXT playbooks into your workspace Knowledge Base. Our Python RAG backend extracts document text, retrieves relevant policy passages, and cites them directly inside every drafted workflow.',
  },
  {
    q: 'Do sensitive workflows run without human authorization?',
    a: 'No - sensitive steps automatically pause inside the Approvals Queue so Owners, Admins, or Managers can review the full prompt, steps, and cited runbook before clicking Approve or Reject.',
  },
  {
    q: 'How do Team and Admin dashboards work together?',
    a: 'Team members organize their daily work, build workflows with step owners, and submit requests of any type. Admins review, bulk-decide, monitor workload, and audit every decision from one shared database.',
  },
  {
    q: 'Do new workspaces come filled with fake demo data, and can I export audit logs?',
    a: 'Every new workspace starts completely clean with zero pre-made tasks or synthetic records. Authorized roles can export full audit histories anytime in CSV, JSON, or TXT formats from Settings or Analytics.',
  },
];

const HOW_IT_WORKS_STEPS = [
  {
    num: '1',
    title: 'Create your workspace',
    body: 'Add your team, upload the PDFs or docs you already rely on, and keep everything in one place.',
  },
  {
    num: '2',
    title: 'Break work into clear steps',
    body: 'Write out a workflow, assign each step to a person, and share it with anyone who needs visibility.',
  },
  {
    num: '3',
    title: 'Approve before anything goes out',
    body: 'Important actions wait for a quick human sign-off, so nothing happens by surprise.',
  },
];

function parseInitialSubPage(): PublicSubPage {
  if (typeof window === 'undefined') return { view: 'home' };
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  if (path === '/blog') return { view: 'blog' };
  if (path.startsWith('/blog/')) {
    const slug = path.slice('/blog/'.length);
    if (BLOG_POSTS.some((p) => p.slug === slug)) {
      return { view: 'blog-post', slug };
    }
    return { view: 'blog' };
  }
  if (path === '/contact') return { view: 'contact' };
  return { view: 'home' };
}

export const PublicWebsite: React.FC<PublicWebsiteProps> = ({
  onSignIn,
  onRegister,
  onOpenWaitlist,
  onInstallPwa,
}) => {
  const [subPage, setSubPage] = useState<PublicSubPage>(parseInitialSubPage);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [navScrolled, setNavScrolled] = useState(false);
  const [hoveredNav, setHoveredNav] = useState<string | null>(null);

  // Testimonials video story modal + view more toggle
  const [activeStoryModal, setActiveStoryModal] = useState<TestimonialStory | null>(null);
  const [showMoreTestimonials, setShowMoreTestimonials] = useState(false);

  // Home 4-Blog category filter
  const [homeBlogCategory, setHomeBlogCategory] = useState<'All' | BlogCategory>('All');

  // FAQ accordion state
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(0);

  // Navbar scroll elevation listener
  const { scrollY } = useScroll();
  useMotionValueEvent(scrollY, 'change', (latest) => {
    setNavScrolled(latest > 24);
  });

  const navigateSubPage = useCallback((next: PublicSubPage, pushHistory = true) => {
    setSubPage(next);
    setMobileMenuOpen(false);
    if (typeof window !== 'undefined') {
      if (pushHistory) {
        const targetPath =
          next.view === 'blog'
            ? '/blog'
            : next.view === 'blog-post'
            ? `/blog/${next.slug}`
            : next.view === 'contact'
            ? '/contact'
            : '/';
        if (window.location.pathname !== targetPath) {
          window.history.pushState({ publicSubPage: next }, '', targetPath);
        }
      }
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setSubPage(parseInitialSubPage());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    if (!activeStoryModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActiveStoryModal(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeStoryModal]);

  const navigateHomeSection = useCallback(
    (sectionId: string) => {
      setMobileMenuOpen(false);
      if (sectionId === 'top') {
        navigateSubPage({ view: 'home' });
        return;
      }
      if (subPage.view !== 'home') {
        navigateSubPage({ view: 'home' });
        setTimeout(() => {
          const el = document.getElementById(sectionId);
          if (el) el.scrollIntoView({ behavior: 'smooth' });
        }, 80);
      } else {
        const el = document.getElementById(sectionId);
        if (el) el.scrollIntoView({ behavior: 'smooth' });
      }
    },
    [subPage.view, navigateSubPage]
  );

  const filteredHomeBlogs =
    homeBlogCategory === 'All'
      ? BLOG_POSTS
      : BLOG_POSTS.filter((p) => p.category === homeBlogCategory);

  const activeArticle =
    subPage.view === 'blog-post'
      ? BLOG_POSTS.find((p) => p.slug === subPage.slug) || BLOG_POSTS[0]
      : null;

  const navItems = [
    { key: 'home', label: 'Home', icon: Home, action: () => navigateSubPage({ view: 'home' }), active: subPage.view === 'home' },
    { key: 'how', label: 'How it works', icon: GitBranch, action: () => navigateHomeSection('how-it-works'), active: false },
    { key: 'waitlist', label: 'Waitlist', icon: Sparkles, action: onOpenWaitlist, active: false, externalArrow: true },
    {
      key: 'blog',
      label: 'Blog',
      icon: BookOpen,
      action: () => navigateSubPage({ view: 'blog' }),
      active: subPage.view === 'blog' || subPage.view === 'blog-post',
    },
    {
      key: 'contact',
      label: 'Contact',
      icon: ArrowUpRight,
      action: () => navigateSubPage({ view: 'contact' }),
      active: subPage.view === 'contact',
    },
  ];

  return (
    <MotionConfig reducedMotion="user">
      <div
        id="top"
        className="min-h-screen bg-white text-black flex flex-col md:pl-[176px] font-sans selection:bg-black selection:text-white"
      >
        {/* DESKTOP LEFT BLACK RAIL HEADER (VSCO-Inspired Editorial Rail) */}
        <aside className="hidden md:flex fixed inset-y-0 left-0 z-40 w-[176px] bg-black text-white border-r border-white/10 flex-col justify-between px-4 py-6">
          <div className="space-y-8">
            <button
              type="button"
              onClick={() => navigateSubPage({ view: 'home' })}
              className="inline-flex items-center gap-2.5 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white rounded-md"
            >
              <img
                src="/icons/favicon_io/apple-touch-icon.png"
                alt="FLOWSTATE"
                className="w-7 h-7 rounded-full object-cover border border-white/20 shrink-0"
              />
              <span className="font-display text-[13px] font-semibold tracking-[0.12em] uppercase text-white">
                FLOWSTATE
              </span>
            </button>

            <nav aria-label="Primary navigation" className="space-y-1.5">
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={item.action}
                    className={`w-full flex items-center justify-between gap-2 px-2 py-2 rounded-lg text-[11px] font-display uppercase tracking-[0.12em] transition-colors cursor-pointer ${
                      item.active
                        ? 'text-white bg-white/10 font-semibold'
                        : 'text-neutral-400 hover:text-white hover:bg-white/5'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2.5 truncate">
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.externalArrow && <ArrowUpRight className="w-3 h-3 shrink-0 opacity-70" />}
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="space-y-2.5">
            <button
              type="button"
              onClick={onRegister}
              className="w-full py-2.5 px-4 rounded-full bg-white hover:bg-neutral-200 text-black text-[11px] font-display font-semibold uppercase tracking-[0.12em] transition-colors cursor-pointer"
            >
              Get started
            </button>
            <button
              type="button"
              onClick={onSignIn}
              className="w-full py-2.5 px-4 rounded-full border border-white/30 hover:border-white text-white text-[11px] font-display font-medium uppercase tracking-[0.12em] transition-colors cursor-pointer"
            >
              Sign in
            </button>
          </div>
        </aside>

        {/* MOBILE TOP BLACK HEADER */}
        <header className="md:hidden sticky top-0 z-40 bg-black text-white border-b border-white/10 px-4 h-14 flex items-center justify-between">
          <button
            type="button"
            onClick={() => navigateSubPage({ view: 'home' })}
            className="inline-flex items-center gap-2.5 cursor-pointer"
          >
            <img
              src="/icons/favicon_io/apple-touch-icon.png"
              alt="FLOWSTATE"
              className="w-7 h-7 rounded-full object-cover border border-white/20"
            />
            <span className="font-display text-xs font-semibold tracking-[0.12em] uppercase text-white">
              FLOWSTATE
            </span>
          </button>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            className="w-9 h-9 rounded-lg border border-white/20 flex items-center justify-center text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>

          <AnimatePresence>
            {mobileMenuOpen && (
              <motion.div
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.2, ease: ARIXO_EASE }}
                className="fixed inset-x-0 top-14 bg-black border-b border-white/15 p-5 space-y-4 z-50"
              >
                <div className="flex flex-col space-y-2">
                  {navItems.map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => {
                          setMobileMenuOpen(false);
                          item.action();
                        }}
                        className="flex items-center gap-2.5 py-2 text-xs font-display uppercase tracking-[0.12em] text-neutral-300 hover:text-white text-left cursor-pointer"
                      >
                        <Icon className="w-3.5 h-3.5" />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="pt-3 border-t border-white/15 flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      onSignIn();
                    }}
                    className="flex-1 py-2.5 rounded-full border border-white/30 text-[11px] font-mono uppercase tracking-[0.12em] text-white cursor-pointer"
                  >
                    Sign in
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      onRegister();
                    }}
                    className="flex-1 py-2.5 rounded-full bg-white text-black text-[11px] font-mono font-semibold uppercase tracking-[0.12em] cursor-pointer"
                  >
                    Get started
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </header>

        {/* Sub-pages: Blog Archive, Single Blog Reader, Contact */}
        {subPage.view === 'blog' && (
          <BlogArchiveView
            onSelectPost={(slug) => navigateSubPage({ view: 'blog-post', slug })}
            onRegister={onRegister}
            onOpenWaitlist={onOpenWaitlist}
          />
        )}

        {subPage.view === 'blog-post' && activeArticle && (
          <BlogArticleView
            post={activeArticle}
            onBackToBlog={() => navigateSubPage({ view: 'blog' })}
            onSelectPost={(slug) => navigateSubPage({ view: 'blog-post', slug })}
            onRegister={onRegister}
          />
        )}

        {subPage.view === 'contact' && (
          <ContactView onRegister={onRegister} onOpenWaitlist={onOpenWaitlist} />
        )}

        {/* MAIN HOME PAGE - KINETIC ARIXO EDITORIAL ARCHITECTURE (PURE WHITE, BLACK FONT, BLACK DOT) */}
        {subPage.view === 'home' && (
          <main className="flex-1 bg-white text-black">
            {/* 1. HERO SECTION - LEFT-ALIGNED MASKED REVEAL + SCROLL-TILT 3-PANE LIVING APP SCREEN */}
            <section className="pt-12 sm:pt-20 pb-16 sm:pb-24 px-6 sm:px-12">
              <div className="max-w-[1280px] mx-auto flex flex-col items-start gap-8">
                {/* Left-Aligned Header Stack */}
                <div className="flex flex-col items-start gap-5 max-w-[820px]">
                  {/* Masked Line-by-Line Editorial Display Headline with Signature Black Dot */}
                  <h1
                    className="font-display font-medium tracking-[-0.045em] leading-[1.03] text-black [text-wrap:balance]"
                    style={{ fontSize: 'clamp(2.85rem, 6.2vw, 5.25rem)' }}
                  >
                    <MaskedHeadlineLine delay={0.1}>Organize your</MaskedHeadlineLine>
                    <MaskedHeadlineLine delay={0.19}>
                      workflows and tasks<span className="text-black">.</span>
                    </MaskedHeadlineLine>
                  </h1>

                  {/* Concise Left-Aligned Subheadline */}
                  <motion.p
                    initial={{ opacity: 0, y: 18 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.65, delay: 0.28, ease: ARIXO_EASE }}
                    className="text-base sm:text-[18px] text-neutral-600 font-normal leading-[1.55] max-w-[540px]"
                  >
                    Manage personal and professional tasks, structured workflows, knowledge base documents, and approvals in one clean dashboard.
                  </motion.p>

                  {/* CTA Buttons Row with Spring Tactility */}
                  <motion.div
                    initial={{ opacity: 0, y: 18 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.65, delay: 0.36, ease: ARIXO_EASE }}
                    className="flex flex-wrap items-center gap-2.5 pt-2"
                  >
                    <motion.button
                      type="button"
                      whileHover={{ scale: 1.02 }}
                      whileTap={{ scale: 0.97 }}
                      transition={ARIXO_SNAPPY_SPRING}
                      onClick={onRegister}
                      className="group inline-flex items-center gap-2 px-5 py-3 rounded-lg bg-black hover:bg-neutral-800 text-white text-[14px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <span>Try Flowstate free</span>
                      <ArrowRight className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-0.5" />
                    </motion.button>
                    {false && (
                      <button
                        type="button"
                        onClick={onInstallPwa}
                        className="inline-flex items-center gap-1.5 px-3.5 py-3 rounded-lg text-neutral-600 hover:text-black text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Install app</span>
                      </button>
                    )}
                  </motion.div>
                </div>
              </div>
            </section>

            {/* 2. HOW IT WORKS - CALM EDITORIAL LIST (NO BOXES, NO ICON BADGES) */}
            <section
              id="how-it-works"
              className="py-20 sm:py-28 px-6 sm:px-12 border-t border-black/[0.07] bg-white"
            >
              <div className="max-w-[1280px] mx-auto grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-16 items-start">
                <ScrollReveal className="lg:col-span-5 space-y-4">
                  <h2
                    className="font-display font-medium tracking-[-0.04em] leading-[1.06] text-black [text-wrap:balance]"
                    style={{ fontSize: 'clamp(2.25rem, 4.2vw, 3.35rem)' }}
                  >
                    How it works.
                  </h2>
                  <p className="text-base sm:text-[17px] text-neutral-600 leading-relaxed max-w-[34ch]">
                    Three simple habits that keep your team on the same page without extra meetings.
                  </p>
                </ScrollReveal>

                <div className="lg:col-span-7 divide-y divide-black/[0.08]">
                  {HOW_IT_WORKS_STEPS.map((step, idx) => (
                    <ScrollReveal
                      key={step.num}
                      delay={idx * 0.08}
                      className="py-7 first:pt-0 last:pb-0 flex items-baseline gap-6 sm:gap-8"
                    >
                      <span className="font-display text-lg font-medium text-neutral-400 tabular-nums shrink-0">
                        {step.num}
                      </span>
                      <div className="space-y-1.5">
                        <h3 className="font-display text-xl font-medium tracking-[-0.02em] text-black">
                          {step.title}
                        </h3>
                        <p className="text-[15px] text-neutral-600 leading-relaxed max-w-[52ch]">
                          {step.body}
                        </p>
                      </div>
                    </ScrollReveal>
                  ))}
                </div>
              </div>
            </section>
          </main>
        )}

        {/* Animated Testimonial Story Modal (Arixo Video/Story Dialog) */}
        <AnimatePresence>
          {activeStoryModal && (
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-labelledby="story-modal-title"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              onClick={() => setActiveStoryModal(null)}
              className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 sm:p-6"
            >
              <motion.div
                initial={{ opacity: 0, scale: 0.94, y: 12 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.96, y: 8 }}
                transition={{ duration: 0.28, ease: ARIXO_EASE }}
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-2xl rounded-2xl border border-black/10 bg-white text-black shadow-2xl overflow-hidden"
              >
                <div className="relative h-64 sm:h-72 bg-black">
                  {activeStoryModal.videoImage && (
                    <img
                      src={activeStoryModal.videoImage}
                      alt={activeStoryModal.videoAlt || activeStoryModal.name}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover grayscale opacity-85"
                    />
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/30 to-transparent" />
                  <button
                    type="button"
                    onClick={() => setActiveStoryModal(null)}
                    aria-label="Close customer story"
                    className="absolute top-4 right-4 w-9 h-9 rounded-full bg-white text-black flex items-center justify-center hover:bg-neutral-200 transition-colors cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                  <div className="absolute bottom-5 left-6 right-6 text-white">
                    <div id="story-modal-title" className="font-display text-xl font-medium">
                      {activeStoryModal.name}
                    </div>
                    <div className="text-xs text-white/75 mt-0.5">{activeStoryModal.role}</div>
                  </div>
                </div>
                <div className="p-6 sm:p-8 space-y-6">
                  <blockquote className="text-base sm:text-lg text-black leading-relaxed font-normal">
                    “{activeStoryModal.quote}”
                  </blockquote>
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-black/[0.08]">
                    <span className="text-xs text-neutral-500">
                      Verified Flowstate operations deployment
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveStoryModal(null);
                        onRegister();
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-black hover:bg-neutral-800 text-white text-xs font-medium transition-colors cursor-pointer"
                    >
                      <span>Create workspace</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Footer (All links wired, NO Pricing) */}
        <Footer
          onSignIn={onSignIn}
          onRegister={onRegister}
          onOpenWaitlist={onOpenWaitlist}
          onInstallPwa={onInstallPwa}
          onNavigateHomeSection={navigateHomeSection}
          onOpenBlog={() => navigateSubPage({ view: 'blog' })}
          onOpenContact={() => navigateSubPage({ view: 'contact' })}
        />
      </div>
    </MotionConfig>
  );
};
