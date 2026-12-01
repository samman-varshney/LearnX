import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from '@/context/AuthContext';
import { ThemeProvider } from '@/context/ThemeContext';
import { Layout } from '@/components/Layout';
import { AuthPage } from '@/pages/AuthPage';
import { SubjectsPage } from '@/pages/SubjectsPage';
import { SubjectWorkspacePage } from '@/pages/SubjectWorkspacePage';
import { PhasePlaceholderPage } from '@/pages/PhasePlaceholderPage';

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm text-muted-foreground">
        Loading LearnX...
      </div>
    );
  }
  if (!user) return <Navigate to="/auth" replace />;
  return <>{children}</>;
}

export function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
          <Route path="/auth" element={<AuthPage />} />
          <Route
            element={
              <ProtectedRoute>
                <Layout />
              </ProtectedRoute>
            }
          >
            <Route path="/subjects" element={<SubjectsPage />} />
            <Route path="/subjects/:subjectId" element={<SubjectWorkspacePage />} />
            <Route
              path="/tutor"
              element={
                <PhasePlaceholderPage
                  title="Grounded AI Tutor"
                  phase="Phase 2"
                  description="LangChain RAG chat strictly grounded in your uploaded PDFs with clickable source section citations."
                />
              }
            />
            <Route
              path="/revision"
              element={
                <PhasePlaceholderPage
                  title="Daily Revision Queue"
                  phase="Phase 3"
                  description="SM-2 spaced-repetition scheduler prioritizing overdue and due-today topics with 5-MCQ recall sessions."
                />
              }
            />
            <Route
              path="/analytics"
              element={
                <PhasePlaceholderPage
                  title="Learning Analytics"
                  phase="Phase 4"
                  description="Topic mastery breakdown, accuracy trends, study streaks, upcoming revisions, and shareable progress links."
                />
              }
            />
            <Route path="*" element={<Navigate to="/subjects" replace />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </AuthProvider>
    </ThemeProvider>
  );
}

export default App;
