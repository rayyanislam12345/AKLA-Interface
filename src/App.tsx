import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate, useParams, useLocation } from "react-router-dom";
import { ThemeProvider } from "next-themes";
import { AuthProvider } from "@/hooks/useAuth";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { RouteErrorBoundary } from "@/components/ErrorBoundary";
import { AppLayout } from "@/components/AppLayout";
import Auth from "./pages/Auth";
import ResetPassword from "./pages/ResetPassword";
import Dashboard from "./pages/Dashboard";
import MattersPage from "./pages/MattersPage";
import TransactionsPage from "./pages/TransactionsPage";
import IntakeTrayPage from "./pages/IntakeTrayPage";
import TransactionDeliverablePage from "./pages/TransactionDeliverablePage";
import TransactionProjectPage from "./pages/TransactionProjectPage";
import TransactionsOverviewPage from "./pages/TransactionsOverviewPage";
import TransactionsMinePage from "./pages/TransactionsMinePage";
import ArrivedPage from "./pages/ArrivedPage";
import MatterWorkspacePage from "./pages/MatterWorkspacePage";
import AssistantSearchPage from "./pages/AssistantSearchPage";
import SharePointSearchPage from "./pages/SharePointSearchPage";
import MailSearchPage from "./pages/MailSearchPage";
import AiWorkspacePage from "./pages/AiWorkspacePage";
import RecordMeetingPage from "./pages/RecordMeetingPage";
import DocumentTypesPage from "./pages/DocumentTypesPage";
import PrecedentLibraryPage from "./pages/PrecedentLibraryPage";
import CaselawResearchPage from "./pages/CaselawResearchPage";
import StandardizeDocumentTypePage from "./pages/StandardizeDocumentTypePage";
import StandardisationPage from "./pages/StandardisationPage";
import MandateOpportunitiesPage from "./pages/MandateOpportunitiesPage";
import WhatsAppActivityPage from "./pages/WhatsAppActivityPage";
import ClientsPage from "./pages/ClientsPage";
import TodaysTimesheetPage from "./pages/TodaysTimesheetPage";
import TeamPage from "./pages/TeamPage";
import HelpPage from "./pages/HelpPage";
import SettingsPage from "./pages/SettingsPage";
import ClaudePage from "./pages/ClaudePage";
import LegalUpdatesPage from "./pages/LegalUpdatesPage";
import NotFound from "./pages/NotFound";
import AiLayout from "./ai/layout/AiLayout";
import AiHomePage from "./ai/pages/AiHomePage";
import AiChatPage from "./ai/pages/AiChatPage";
import AiProjectPage from "./ai/pages/AiProjectPage";
import AiDocumentPage from "./ai/pages/AiDocumentPage";

const queryClient = new QueryClient();

// Ask AI, Draft with AI and Review with AI used to be three pages; they're
// now tabs of the AI Workspace. Old URLs (bookmarks, in-flight sessions)
// land on the right tab — and, for a review, the right document.
// Search moved under the AI Assistant; old links (and the project page's
// "Search project" button) keep their query string.
function RedirectSearch() {
  const { search } = useLocation();
  const p = new URLSearchParams(search);
  if (!p.has("tab")) p.set("tab", "projects");
  return <Navigate to={`/assistant/search?${p.toString()}`} replace />;
}

function RedirectToAiWorkspace({ mode }: { mode: "ask" | "draft" | "review" }) {
  const { matterId, matterDocumentId } = useParams<{ matterId: string; matterDocumentId?: string }>();
  const params = new URLSearchParams({ mode });
  if (mode === "review" && matterDocumentId) params.set("doc", matterDocumentId);
  return <Navigate to={`/matters/${matterId}/ai?${params.toString()}`} replace />;
}

const App = () => {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
        <AuthProvider>
          <TooltipProvider>
            <Toaster />
            <Sonner />
            <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
              <RouteErrorBoundary>
                <Routes>
                  <Route path="/" element={<Navigate to="/transactions" replace />} />
                  <Route path="/auth" element={<Auth />} />
                  <Route path="/reset-password" element={<ResetPassword />} />
                  <Route
                    path="/dashboard"
                    element={
                      <ProtectedRoute>
                        <AppLayout>
                          <Dashboard />
                        </AppLayout>
                      </ProtectedRoute>
                    }
                  />
                  <Route path="/transactions" element={<ProtectedRoute><AppLayout><TransactionsOverviewPage /></AppLayout></ProtectedRoute>} />
                  <Route path="/transactions/mine" element={<ProtectedRoute><AppLayout><TransactionsMinePage /></AppLayout></ProtectedRoute>} />
                  <Route path="/transactions/all" element={<ProtectedRoute><AppLayout><TransactionsPage /></AppLayout></ProtectedRoute>} />
                  <Route path="/transactions/p/:matterId" element={<ProtectedRoute><AppLayout><TransactionProjectPage /></AppLayout></ProtectedRoute>} />
                  <Route path="/transactions/tray" element={<ProtectedRoute><AppLayout><IntakeTrayPage /></AppLayout></ProtectedRoute>} />
                  <Route path="/transactions/d/:rowId" element={<ProtectedRoute><AppLayout><TransactionDeliverablePage /></AppLayout></ProtectedRoute>} />
                  <Route path="/transactions/arrived" element={<ProtectedRoute><AppLayout><ArrivedPage /></AppLayout></ProtectedRoute>} />
                  <Route path="/search" element={<RedirectSearch />} />
                  <Route path="/assistant/search" element={<ProtectedRoute><AppLayout><AssistantSearchPage /></AppLayout></ProtectedRoute>} />
                  <Route path="/sharepoint-search" element={<ProtectedRoute><AppLayout><SharePointSearchPage /></AppLayout></ProtectedRoute>} />
                  <Route path="/email-search" element={<ProtectedRoute><AppLayout><MailSearchPage /></AppLayout></ProtectedRoute>} />
                  <Route path="/caselaw-research" element={<ProtectedRoute><AppLayout><CaselawResearchPage /></AppLayout></ProtectedRoute>} />
                  <Route
                    path="/matters"
                    element={
                      <ProtectedRoute>
                        <AppLayout>
                          <MattersPage />
                        </AppLayout>
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/matters/:matterId"
                    element={
                      <ProtectedRoute>
                        <AppLayout>
                          <MatterWorkspacePage />
                        </AppLayout>
                      </ProtectedRoute>
                    }
                  />
                  <Route path="/claude" element={<ProtectedRoute><AppLayout><ClaudePage /></AppLayout></ProtectedRoute>} />
                  <Route path="/legal-updates" element={<ProtectedRoute><AppLayout><LegalUpdatesPage /></AppLayout></ProtectedRoute>} />
                  <Route path="/assistant" element={<ProtectedRoute><AppLayout><AiWorkspacePage /></AppLayout></ProtectedRoute>} />
                  {/* The new AI workspace: its own shell, no AppLayout. Pages
                      not built yet (the library) land on Home. */}
                  <Route path="/ai" element={<ProtectedRoute><AiLayout /></ProtectedRoute>}>
                    <Route index element={<AiHomePage />} />
                    <Route path="c/:threadId" element={<AiChatPage />} />
                    <Route path="p/:matterId" element={<AiProjectPage />} />
                    <Route path="d/:versionId" element={<AiDocumentPage />} />
                    <Route path="*" element={<Navigate to="/ai" replace />} />
                  </Route>
                  <Route
                    path="/matters/:matterId/ai"
                    element={
                      <ProtectedRoute>
                        <AppLayout>
                          <AiWorkspacePage />
                        </AppLayout>
                      </ProtectedRoute>
                    }
                  />
                  <Route path="/matters/:matterId/chat" element={<RedirectToAiWorkspace mode="ask" />} />
                  <Route path="/matters/:matterId/draft" element={<RedirectToAiWorkspace mode="draft" />} />
                  <Route
                    path="/matters/:matterId/documents/:matterDocumentId/review"
                    element={<RedirectToAiWorkspace mode="review" />}
                  />
                  <Route
                    path="/timesheet"
                    element={
                      <ProtectedRoute>
                        <AppLayout>
                          <TodaysTimesheetPage />
                        </AppLayout>
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/record-meeting"
                    element={
                      <ProtectedRoute>
                        <AppLayout>
                          <RecordMeetingPage />
                        </AppLayout>
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/precedent-library"
                    element={
                      <ProtectedRoute>
                        <AppLayout>
                          <PrecedentLibraryPage />
                        </AppLayout>
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/precedent-library/standardize/:documentTypeId/build"
                    element={
                      <ProtectedRoute>
                        <AppLayout>
                          <StandardisationPage />
                        </AppLayout>
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/precedent-library/standardize/:documentTypeId"
                    element={
                      <ProtectedRoute>
                        <AppLayout>
                          <StandardizeDocumentTypePage />
                        </AppLayout>
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/mandate-opportunities"
                    element={
                      <ProtectedRoute>
                        <AppLayout>
                          <MandateOpportunitiesPage />
                        </AppLayout>
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/whatsapp-activity"
                    element={
                      <ProtectedRoute>
                        <AppLayout>
                          <WhatsAppActivityPage />
                        </AppLayout>
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/document-types"
                    element={
                      <ProtectedRoute>
                        <AppLayout>
                          <DocumentTypesPage />
                        </AppLayout>
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/clients"
                    element={
                      <ProtectedRoute>
                        <AppLayout>
                          <ClientsPage />
                        </AppLayout>
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/team"
                    element={
                      <ProtectedRoute>
                        <AppLayout>
                          <TeamPage />
                        </AppLayout>
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/help"
                    element={
                      <ProtectedRoute>
                        <AppLayout>
                          <HelpPage />
                        </AppLayout>
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/settings"
                    element={
                      <ProtectedRoute>
                        <AppLayout>
                          <SettingsPage />
                        </AppLayout>
                      </ProtectedRoute>
                    }
                  />
                  <Route path="*" element={<NotFound />} />
                </Routes>
              </RouteErrorBoundary>
            </BrowserRouter>
          </TooltipProvider>
        </AuthProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
};

export default App;
