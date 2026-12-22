import type { ReactNode } from 'react';
import GpaPageLayout from '@/components/gpa/GpaPageLayout';
import type { StudentHubTab } from '@/pages/StudentHub';

export default function GpaPage({ children, title, backTab, topLevel }: { children: ReactNode; title?: string; backTab?: StudentHubTab; topLevel?: boolean }) {
  return <GpaPageLayout title={title} backTab={backTab} topLevel={topLevel}>{children}</GpaPageLayout>;
}
