import React from 'react';
import {
  ArrowRight,
  Award,
  CheckCircle2,
  FolderGit2,
  Lock,
  ShieldCheck,
  Users,
  Video,
} from 'lucide-react';

interface LandingPageProps {
  onOpenAuth: (mode: 'register' | 'login') => void;
  isDark: boolean;
  onToggleTheme: () => void;
}

export const LandingPage: React.FC<LandingPageProps> = ({ onOpenAuth, isDark, onToggleTheme }) => {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/95 backdrop-blur dark:border-slate-800 dark:bg-slate-950/95">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-8 px-6 py-4">
          <a
            href="#top"
            className="font-display text-xl font-bold tracking-tight text-indigo-950 dark:text-white whitespace-nowrap shrink-0"
          >
            CampusConnect
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600 dark:text-slate-300">
            <a
              href="#features"
              className="hover:text-indigo-700 dark:hover:text-blue-400 transition-colors whitespace-nowrap shrink-0"
            >
              Features
            </a>
            <a
              href="#how-it-works"
              className="hover:text-indigo-700 dark:hover:text-blue-400 transition-colors whitespace-nowrap shrink-0"
            >
              How It Works
            </a>
            <a
              href="#verification"
              className="hover:text-indigo-700 dark:hover:text-blue-400 transition-colors whitespace-nowrap shrink-0"
            >
              Verification
            </a>
            <button
              type="button"
              onClick={() => onOpenAuth('login')}
              className="hover:text-indigo-700 dark:hover:text-blue-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Sign In
            </button>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => onOpenAuth('register')}
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-900 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              Get Started
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      <main id="top">
        {/* Hero Section */}
        <section className="mx-auto max-w-7xl px-6 py-16 lg:py-24">
          <div className="grid grid-cols-1 items-stretch gap-12 lg:grid-cols-12">
            <div className="flex flex-col justify-center lg:col-span-6">
              <p className="text-sm font-medium text-blue-700 dark:text-blue-400">
                College-Verified Academic &amp; Engineering Ecosystem
              </p>
              <h1
                className="mt-4 font-display font-bold tracking-tight text-slate-950 dark:text-white"
                style={{ fontSize: 'clamp(2.25rem, 4vw, 3.75rem)', lineHeight: 1.08, textWrap: 'balance' }}
              >
                Your Campus. Your Community. Your Future.
              </h1>
              <p className="mt-6 max-w-xl text-base leading-relaxed text-slate-600 dark:text-slate-300 md:text-lg">
                Connect with students, collaborate on projects, discover opportunities, and build your
                professional network — all in one verified student ecosystem.
              </p>
              <div className="mt-8 flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={() => onOpenAuth('register')}
                  className="inline-flex items-center gap-2 rounded-lg bg-indigo-900 px-6 py-3 text-sm font-semibold text-white hover:bg-blue-700 transition-colors cursor-pointer dark:bg-blue-600 dark:hover:bg-blue-500"
                >
                  Get Started
                  <ArrowRight className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onOpenAuth('login')}
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-5 py-3 text-sm font-semibold text-slate-800 hover:bg-slate-100 transition-colors cursor-pointer dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  Sign In to CampusConnect
                </button>
              </div>
              <div className="mt-10 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-slate-200 pt-6 text-xs font-medium text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <span>4-Field ID Verification</span>
                <span aria-hidden="true">·</span>
                <span>Private PRN Protection</span>
                <span aria-hidden="true">·</span>
                <span>Real-Time Rooms &amp; WebRTC Meetings</span>
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="relative h-full min-h-[320px] overflow-hidden rounded-xl border border-slate-200 bg-slate-200 dark:border-slate-800 dark:bg-slate-900">
                <img
                  src="/src/assets/images/hero_campus_collaboration_1796796002500.jpg"
                  alt="University students collaborating with laptops inside a bright contemporary engineering commons"
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
              </div>
            </div>
          </div>
        </section>

        {/* Explore Features Section — Asymmetric Bento Grid */}
        <section id="features" className="border-t border-slate-200 bg-white py-20 dark:border-slate-800 dark:bg-slate-900/40">
          <div className="mx-auto max-w-7xl px-6">
            <div className="max-w-2xl">
              <p className="text-sm font-medium text-blue-700 dark:text-blue-400">
                Unified Collaboration Architecture
              </p>
              <h2 className="mt-2 font-display text-3xl font-bold tracking-tight text-slate-950 dark:text-white">
                Built for serious student builders, clubs, and project teams
              </h2>
              <p className="mt-3 text-base text-slate-600 dark:text-slate-300">
                CampusConnect replaces scattered social feeds, unverified group chats, and expiring meeting links with one authenticated college workspace.
              </p>
            </div>

            <div className="mt-12 grid grid-cols-1 gap-6 lg:grid-cols-12">
              {/* Feature 1: Wide Card */}
              <div className="flex flex-col justify-between overflow-hidden rounded-xl border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-900 lg:col-span-7">
                <div className="p-8">
                  <div className="flex items-center gap-3 text-indigo-900 dark:text-blue-400">
                    <Users className="h-5 w-5" />
                    <span className="text-sm font-semibold">Leader Rooms &amp; Official Club Rooms</span>
                  </div>
                  <h3 className="mt-3 font-display text-xl font-bold text-slate-950 dark:text-white">
                    Structured communities with creator-enforced ownership
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                    Host private Discord-style Leader Rooms with invite-only access, custom channels, @mentions, reactions, and file sharing—where the creator retains permanent authority over moderators and members. Verified club leaders run official Club Rooms with event RSVPs and announcements.
                  </p>
                </div>
                <div className="h-64 w-full border-t border-slate-200 dark:border-slate-800">
                  <img
                    src="/src/assets/images/robotics_lab_workshop_1796796002875.jpg"
                    alt="University robotics workshop with students building drones and testing hardware"
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                </div>
              </div>

              {/* Feature 2: Tall Card */}
              <div className="flex flex-col justify-between overflow-hidden rounded-xl border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-900 lg:col-span-5">
                <div className="p-8">
                  <div className="flex items-center gap-3 text-violet-700 dark:text-violet-400">
                    <FolderGit2 className="h-5 w-5" />
                    <span className="text-sm font-semibold">Temporary Team Rooms</span>
                  </div>
                  <h3 className="mt-3 font-display text-xl font-bold text-slate-950 dark:text-white">
                    Time-boxed hackathon &amp; capstone sprints
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                    Form project teams with start and end dates, task assignments, progress boards, and file upload controls. Teams automatically complete when their end date arrives while creators control archive retention or timeline extensions.
                  </p>
                </div>
                <div className="h-64 w-full border-t border-slate-200 dark:border-slate-800">
                  <img
                    src="/src/assets/images/hackathon_team_sprint_1796796002620.jpg"
                    alt="Student engineering team collaborating beside a glass architecture diagram"
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                </div>
              </div>

              {/* Feature 3 & 4 */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-8 dark:border-slate-800 dark:bg-slate-900 lg:col-span-6">
                <div className="flex items-center gap-3 text-blue-700 dark:text-blue-400">
                  <Award className="h-5 w-5" />
                  <span className="text-sm font-semibold">Professional Student Profiles &amp; Certificates</span>
                </div>
                <h3 className="mt-3 font-display text-xl font-bold text-slate-950 dark:text-white">
                  Showcase verified skills, GitHub work, and academic credentials
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                  Build a LinkedIn-caliber portfolio with PDF, JPG, and PNG certificates, project demonstrations, GitHub and LinkedIn links, and a campus feed supporting likes, comments, saves, and peer discovery across colleges and branches.
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-8 dark:border-slate-800 dark:bg-slate-900 lg:col-span-6">
                <div className="flex items-center gap-3 text-indigo-900 dark:text-blue-400">
                  <Video className="h-5 w-5" />
                  <span className="text-sm font-semibold">Integrated WebRTC Video Conferencing</span>
                </div>
                <h3 className="mt-3 font-display text-xl font-bold text-slate-950 dark:text-white">
                  Permission-gated live video rooms with screen sharing
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                  Launch live audio, video, and screen-sharing sessions directly from any Leader Room, Club Room, or Team Room. Only verified members of that specific room can join the meeting or read its meeting chat.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* How It Works */}
        <section id="how-it-works" className="mx-auto max-w-7xl px-6 py-20">
          <div className="max-w-2xl">
            <p className="text-sm font-medium text-blue-700 dark:text-blue-400">Onboarding Flow</p>
            <h2 className="mt-2 font-display text-3xl font-bold tracking-tight text-slate-950 dark:text-white">
              How CampusConnect verifies every member
            </h2>
          </div>

          <div className="mt-10 grid grid-cols-1 gap-8 border-t border-slate-200 pt-10 dark:border-slate-800 md:grid-cols-2 lg:grid-cols-4">
            <div>
              <h3 className="font-display text-lg font-semibold text-slate-950 dark:text-white">
                01. Submit Registration
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                Create an account with your full name, college, branch, academic year, PRN number, and an official College ID card upload.
              </p>
            </div>
            <div>
              <h3 className="font-display text-lg font-semibold text-slate-950 dark:text-white">
                02. Manual ID Review
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                An authorized administrator checks only four fields—Student Name, PRN Number, College Name, and Branch—against your private ID card.
              </p>
            </div>
            <div>
              <h3 className="font-display text-lg font-semibold text-slate-950 dark:text-white">
                03. Activate Workspace
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                Approved students unlock their personalized dashboard, peer discovery, community feed, certificates, and direct messaging.
              </p>
            </div>
            <div>
              <h3 className="font-display text-lg font-semibold text-slate-950 dark:text-white">
                04. Lead &amp; Ship Together
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                Join official college clubs, launch private Leader Rooms, form temporary Team Rooms, and collaborate via live WebRTC video meetings.
              </p>
            </div>
          </div>
        </section>

        {/* Privacy & Verification Section */}
        <section id="verification" className="border-t border-slate-200 bg-white py-20 dark:border-slate-800 dark:bg-slate-900/40">
          <div className="mx-auto grid max-w-7xl grid-cols-1 items-center gap-12 px-6 lg:grid-cols-12">
            <div className="lg:col-span-5">
              <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800">
                <img
                  src="/src/assets/images/campus_id_verification_1796796002391.jpg"
                  alt="Student identification card beside a laptop on an academic desk"
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
              </div>
            </div>

            <div className="lg:col-span-7">
              <div className="flex items-center gap-2 text-sm font-semibold text-indigo-900 dark:text-blue-400">
                <ShieldCheck className="h-5 w-5" />
                <span>Privacy &amp; Verification Safeguards</span>
              </div>
              <h2 className="mt-3 font-display text-3xl font-bold tracking-tight text-slate-950 dark:text-white">
                Why CampusConnect is fundamentally different from open social networks
              </h2>
              <p className="mt-4 text-base leading-relaxed text-slate-600 dark:text-slate-300">
                Open social platforms allow unverified profiles, spam bots, and public scraping of student data. CampusConnect enforces server-side verification gates before any community route, student directory, or private room becomes reachable.
              </p>
              <div className="mt-8 grid grid-cols-1 gap-6 sm:grid-cols-2">
                <div className="flex items-start gap-3">
                  <Lock className="mt-0.5 h-5 w-5 shrink-0 text-blue-700 dark:text-blue-400" />
                  <div>
                    <h4 className="text-sm font-semibold text-slate-950 dark:text-white">
                      Private ID Cards &amp; Hidden PRNs
                    </h4>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                      College ID uploads are stored privately and served exclusively to authorized verification admins. PRN numbers are never exposed publicly.
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-blue-700 dark:text-blue-400" />
                  <div>
                    <h4 className="text-sm font-semibold text-slate-950 dark:text-white">
                      Verified Club Leadership
                    </h4>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                      Official college Club Rooms can only be created by administrator-authorized club leaders, preventing impersonation.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-200 bg-slate-50 py-10 dark:border-slate-800 dark:bg-slate-950">
        <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-6 px-6 sm:flex-row sm:items-center">
          <div>
            <span className="font-display text-base font-bold text-slate-950 dark:text-white">
              CampusConnect
            </span>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Verified Student Collaboration &amp; Networking Ecosystem
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-6 text-xs font-medium text-slate-600 dark:text-slate-400">
            <button type="button" onClick={onToggleTheme} className="hover:text-slate-950 dark:hover:text-white cursor-pointer">
              {isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            </button>
            <button type="button" onClick={() => onOpenAuth('login')} className="hover:text-slate-950 dark:hover:text-white cursor-pointer">
              Sign In
            </button>
            <button type="button" onClick={() => onOpenAuth('register')} className="hover:text-slate-950 dark:hover:text-white cursor-pointer">
              Create Student Account
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
};
