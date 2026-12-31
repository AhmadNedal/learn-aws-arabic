import { Component, lazy, Suspense, type ReactNode } from 'react'
import { createBrowserRouter, Navigate, Outlet, RouterProvider, useLocation } from 'react-router'
import { AppLayout } from '@/components/layout/AppLayout'
import { ConfirmDialog, Toaster } from '@/components/common/overlays'
import { Button } from '@/components/common/Button'
import { Spinner } from '@/components/common/ui'
import { useUserStore } from '@/store/userStore'
import { t } from '@/localization'
import { PwaBanners } from '@/pwa/PwaBanners'
import { AuthModal } from '@/components/account/AuthModal'
import { useAchievementsWatcher } from '@/hooks/useAchievements'
import { useSeo } from '@/seo/useSeo'
import { GlossaryPopover } from '@/components/glossary/GlossaryPopover'
import { TourOverlay } from '@/components/tour/Tour'

const Onboarding = lazy(() => import('@/pages/Onboarding'))
const Dashboard = lazy(() => import('@/pages/Dashboard'))
const ArchitectureBuilder = lazy(() => import('@/pages/ArchitectureBuilder'))
const Templates = lazy(() => import('@/pages/Templates'))
const Services = lazy(() => import('@/pages/Services'))
const ServiceDetails = lazy(() => import('@/pages/ServiceDetails'))
const LearningPaths = lazy(() => import('@/pages/LearningPaths'))
const LearningPathDetails = lazy(() => import('@/pages/LearningPathDetails'))
const Challenges = lazy(() => import('@/pages/Challenges'))
const ChallengeDetails = lazy(() => import('@/pages/ChallengeDetails'))
const FixChallengeDetails = lazy(() => import('@/pages/FixChallengeDetails'))
const Interviews = lazy(() => import('@/pages/Interviews'))
const InterviewDetails = lazy(() => import('@/pages/InterviewDetails'))
const Achievements = lazy(() => import('@/pages/Achievements'))
const Daily = lazy(() => import('@/pages/Daily'))
const Landing = lazy(() => import('@/pages/Landing'))
const MyArchitectures = lazy(() => import('@/pages/MyArchitectures'))
const Settings = lazy(() => import('@/pages/Settings'))
const NotFound = lazy(() => import('@/pages/NotFound'))
const SharedDesign = lazy(() => import('@/pages/SharedDesign'))
const Exams = lazy(() => import('@/pages/Exams'))
const ExamDetails = lazy(() => import('@/pages/ExamDetails'))
const ExamRunner = lazy(() => import('@/pages/ExamRunner'))
const ExamResult = lazy(() => import('@/pages/ExamResult'))
const Glossary = lazy(() => import('@/pages/Glossary'))
const DockerLab = lazy(() => import('@/pages/DockerLab'))
const K8sLab = lazy(() => import('@/pages/K8sLab'))
const CloudLayout = lazy(() => import('@/pages/cloud/CloudLayout'))
const CloudHome = lazy(() => import('@/pages/cloud/CloudHome'))
const CloudConnect = lazy(() => import('@/pages/cloud/CloudConnect'))
const CloudWorkspace = lazy(() => import('@/pages/cloud/CloudWorkspace'))
const CloudOverview = lazy(() => import('@/pages/cloud/CloudOverview'))
const CloudResources = lazy(() => import('@/pages/cloud/CloudResources'))
const CloudFindings = lazy(() => import('@/pages/cloud/CloudFindings'))
const CloudCosts = lazy(() => import('@/pages/cloud/CloudCosts'))
const CloudArchitecture = lazy(() => import('@/pages/cloud/CloudArchitecture'))
const CloudAssessment = lazy(() => import('@/pages/cloud/CloudAssessment'))
const CloudChanges = lazy(() => import('@/pages/cloud/CloudChanges'))
const CloudAdvisor = lazy(() => import('@/pages/cloud/CloudAdvisor'))
const CloudScans = lazy(() => import('@/pages/cloud/CloudScans'))
const CloudSettings = lazy(() => import('@/pages/cloud/CloudSettings'))
const CloudReport = lazy(() => import('@/pages/cloud/CloudReport'))
const CloudExamples = lazy(() => import('@/pages/cloud/CloudExamples'))
const CloudAdmin = lazy(() => import('@/pages/cloud/CloudAdmin'))
const CloudData = lazy(() => import('@/pages/cloud/CloudData'))
const CloudLab = lazy(() => import('@/pages/cloud/CloudLab'))

function PageFallback() {
  return (
    <div className="flex min-h-[50vh] flex-1 items-center justify-center">
      <Spinner className="size-6" />
    </div>
  )
}

class ErrorBoundary extends Component<{ children: ReactNode }, { error: boolean }> {
  state = { error: false }
  static getDerivedStateFromError() {
    return { error: true }
  }
  componentDidCatch(error: unknown) {
    console.error(error)
  }
  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center">
        <h1 className="text-xl font-bold">{t.errors.boundaryTitle}</h1>
        <p className="text-muted">{t.errors.boundaryText}</p>
        <Button variant="primary" className="mt-3" onClick={() => window.location.reload()}>
          {t.errors.reload}
        </Button>
      </div>
    )
  }
}

/**
 * الصفحات الشخصية (المصمم، تصاميمي، الإعدادات…) تحتاج خطوات البداية أولاً،
 * ونرجّع المستخدم بعدها للصفحة اللي كان رايح عليها.
 */
function RequireOnboarding() {
  const onboarded = useUserStore((s) => s.onboarded)
  const { pathname, search } = useLocation()
  if (!onboarded) return <Navigate to={`/welcome?next=${encodeURIComponent(pathname + search)}`} replace />
  return <Outlet />
}

/** الرئيسية: لوحة المتعلم لمن بدأ، وصفحة تعريفية للزوار ومحركات البحث */
function Home() {
  const onboarded = useUserStore((s) => s.onboarded)
  return onboarded ? <Dashboard /> : <Landing />
}

const page = (el: ReactNode) => <Suspense fallback={<PageFallback />}>{el}</Suspense>

/** الجذر داخل الموجّه: الطبقات العامة التي تحتاج روابط الموجّه */
function Root() {
  useAchievementsWatcher()
  useSeo()
  return (
    <>
      <Outlet />
      <GlossaryPopover />
      <TourOverlay />
    </>
  )
}

const router = createBrowserRouter([
  {
    element: <Root />,
    children: [
      { path: '/welcome', element: page(<Onboarding />) },
      // صفحة التصميم المُشارَك متاحة لأي شخص معه الرابط، حتى قبل خطوات البداية
      { path: '/share', element: page(<SharedDesign />) },
      {
        // صفحات المحتوى عامة: يقدر أي زائر (ومحركات البحث) يقرأها بدون تسجيل
        element: <AppLayout />,
        children: [
          { index: true, element: page(<Home />) },
          {
            element: <RequireOnboarding />,
            children: [
              { path: 'builder', element: page(<ArchitectureBuilder />) },
              { path: 'achievements', element: page(<Achievements />) },
              { path: 'exams/:examId/run', element: page(<ExamRunner />) },
              { path: 'exams/:examId/attempts/:attemptId', element: page(<ExamResult />) },
              { path: 'my-architectures', element: page(<MyArchitectures />) },
              { path: 'settings', element: page(<Settings />) },
            ],
          },
          { path: 'templates', element: page(<Templates />) },
          { path: 'services', element: page(<Services />) },
          { path: 'services/:serviceId', element: page(<ServiceDetails />) },
          { path: 'paths', element: page(<LearningPaths />) },
          { path: 'paths/:pathId', element: page(<LearningPathDetails />) },
          { path: 'challenges', element: page(<Challenges />) },
          { path: 'challenges/fix/:fixId', element: page(<FixChallengeDetails />) },
          { path: 'interviews', element: page(<Interviews />) },
          { path: 'interviews/:interviewId', element: page(<InterviewDetails />) },
          { path: 'challenges/:challengeId', element: page(<ChallengeDetails />) },
          { path: 'exams', element: page(<Exams />) },
          { path: 'exams/:examId', element: page(<ExamDetails />) },
          { path: 'glossary', element: page(<Glossary />) },
          { path: 'docker-lab', element: page(<DockerLab />) },
          { path: 'k8s-lab', element: page(<K8sLab />) },
          { path: 'daily', element: page(<Daily />) },
          {
            // Cloud Intelligence: requires a signed-in account (checked inside CloudLayout)
            path: 'cloud',
            element: page(<CloudLayout />),
            children: [
              { index: true, element: page(<CloudHome />) },
              { path: 'connect', element: page(<CloudConnect />) },
              { path: 'examples', element: page(<CloudExamples />) },
              { path: 'admin', element: page(<CloudAdmin />) },
              { path: 'data', element: page(<CloudData />) },
              { path: 'lab', element: page(<CloudLab />) },
              { path: ':id/report', element: page(<CloudReport />) },
              {
                path: ':id',
                element: page(<CloudWorkspace />),
                children: [
                  { index: true, element: page(<CloudOverview />) },
                  { path: 'resources', element: page(<CloudResources />) },
                  { path: 'findings', element: page(<CloudFindings />) },
                  { path: 'costs', element: page(<CloudCosts />) },
                  { path: 'architecture', element: page(<CloudArchitecture />) },
                  { path: 'assessment', element: page(<CloudAssessment />) },
                  { path: 'changes', element: page(<CloudChanges />) },
                  { path: 'advisor', element: page(<CloudAdvisor />) },
                  { path: 'scans', element: page(<CloudScans />) },
                  { path: 'settings', element: page(<CloudSettings />) },
                ],
              },
            ],
          },
          { path: '*', element: page(<NotFound />) },
        ],
      },
    ],
  },
])

export default function App() {
  return (
    <ErrorBoundary>
      <RouterProvider router={router} />
      <ConfirmDialog />
      <Toaster />
      <PwaBanners />
      <AuthModal />
    </ErrorBoundary>
  )
}
