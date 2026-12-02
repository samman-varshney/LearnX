import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from '@/context/AuthContext';
import { ThemeProvider } from '@/context/ThemeContext';
import { Layout } from '@/components/Layout';
import { AuthPage } from '@/pages/AuthPage';
import { SubjectsPage } from '@/pages/SubjectsPage';
import { SubjectWorkspacePage } from '@/pages/SubjectWorkspacePage';
import { QuizPage } from '@/pages/QuizPage';
import { TutorPage } from '@/pages/TutorPage';
import { PhasePlaceholderPage } from '@/pages/PhasePlaceholderPage';
import { AdminPage } from '@/pages/AdminPage';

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

function StudentRoute({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  if (user?.role === 'admin') {
    return <Navigate to="/admin" replace />;
  }
  return <>{children}</>;
}

function AdminRoute({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  if (user?.role !== 'admin') {
    return <Navigate to="/subjects" replace />;
  }
  return <>{children}</>;
}

export function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<AuthPage />} />
            <Route path="/login" element={<AuthPage />} />
            <Route path="/auth" element={<AuthPage />} />
            <Route
              path="/quiz/:quizId"
              element={
                <ProtectedRoute>
                  <StudentRoute>
                    <QuizPage />
                  </StudentRoute>
                </ProtectedRoute>
              }
            />
            <Route
              path="/quiz/attempt/:attemptId"
              element={
                <ProtectedRoute>
                  <StudentRoute>
                    <QuizPage />
                  </StudentRoute>
                </ProtectedRoute>
              }
            />
            <Route
              element={
                <ProtectedRoute>
                  <Layout />
                </ProtectedRoute>
              }
            >
              <Route
                path="/admin"
                element={
                  <AdminRoute>
                    <AdminPage />
                  </AdminRoute>
                }
              />
              <Route
                path="/subjects"
                element={
                  <StudentRoute>
                    <SubjectsPage />
                  </StudentRoute>
                }
              />
              <Route
                path="/subjects/:subjectId"
                element={
                  <StudentRoute>
                    <SubjectWorkspacePage />
                  </StudentRoute>
                }
              />
              <Route
                path="/tutor"
                element={
                  <StudentRoute>
                    <TutorPage />
                  </StudentRoute>
                }
              />
              <Route
                path="/revision"
                element={
                  <StudentRoute>
                    <PhasePlaceholderPage
                      title="Daily Revision Queue"
                      phase="Phase 4"
                      description="SM-2 spaced-repetition scheduler prioritizing overdue and due-today topics with 5-MCQ recall sessions."
                    />
                  </StudentRoute>
                }
              />
              <Route
                path="/analytics"
                element={
                  <StudentRoute>
                    <PhasePlaceholderPage
                      title="Learning Analytics"
                      phase="Phase 5"
                      description="Topic mastery breakdown, accuracy trends, study streaks, upcoming revisions, and shareable progress links."
                    />
                  </StudentRoute>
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
