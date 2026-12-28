import { createRootRoute, createRoute, createRouter, redirect } from '@tanstack/react-router';
import { WorkspaceProvider } from './contexts/WorkspaceContext';
import { AppShell } from './router/AppShell';
import {
  LibraryRoutePage,
  ListenRoutePage,
  ProjectDetailRoutePage,
  RadarRoutePage,
  SettingsRoutePage,
  StudioRoutePage,
  VoicesRoutePage,
  type SettingsSearch,
  type StudioSearch,
} from './router/routePages';

function parseStudioSearch(search: Record<string, unknown>): StudioSearch {
  const out: StudioSearch = {};
  if (
    search.fineTune === true ||
    search.fineTune === 'true' ||
    search.fineTune === 1 ||
    search.fineTune === '1'
  ) {
    out.fineTune = true;
  }
  const rawStep = typeof search.step === 'number' ? search.step : Number(search.step);
  if (rawStep === 1 || rawStep === 2 || rawStep === 3) out.step = rawStep;
  return out;
}

function parseSettingsSearch(search: Record<string, unknown>): SettingsSearch {
  if (search.tab === 'general' || search.tab === 'keys' || search.tab === 'engines') {
    return { tab: search.tab };
  }
  return {};
}

function RootComponent() {
  return (
    <WorkspaceProvider>
      <AppShell />
    </WorkspaceProvider>
  );
}

const rootRoute = createRootRoute({ component: RootComponent });
const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  beforeLoad: () => {
    throw redirect({ to: '/radar' });
  },
});
const studioRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/studio',
  validateSearch: parseStudioSearch,
  component: function StudioRoute() {
    return <StudioRoutePage search={studioRoute.useSearch()} />;
  },
});
const projectDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/projects/$projectId',
  component: function ProjectDetailRoute() {
    const { projectId } = projectDetailRoute.useParams();
    return <ProjectDetailRoutePage projectId={projectId} />;
  },
});
const radarRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/radar',
  component: RadarRoutePage,
});
const libraryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/library',
  component: LibraryRoutePage,
});
const listenRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/listen/$episodeId',
  component: function ListenRoute() {
    const { episodeId } = listenRoute.useParams();
    return <ListenRoutePage episodeId={episodeId} />;
  },
});
const voicesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/voices',
  component: VoicesRoutePage,
});
const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/settings',
  validateSearch: parseSettingsSearch,
  component: function SettingsRoute() {
    return <SettingsRoutePage search={settingsRoute.useSearch()} />;
  },
});
const catchAllRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '$',
  beforeLoad: () => {
    throw redirect({ to: '/studio' });
  },
});

export const router = createRouter({
  routeTree: rootRoute.addChildren([
    indexRoute,
    studioRoute,
    projectDetailRoute,
    radarRoute,
    libraryRoute,
    listenRoute,
    voicesRoute,
    settingsRoute,
    catchAllRoute,
  ]),
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
