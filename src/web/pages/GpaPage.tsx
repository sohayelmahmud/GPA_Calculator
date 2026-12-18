import type { ReactNode } from 'react';
import GpaPageLayout from '@/components/gpa/GpaPageLayout';
import type { StudentHubTab } from '@/pages/StudentHub';

export default function GpaPage({ children, title, backTab }: { children: ReactNode; title?: string; backTab?: StudentHubTab }) {
  return <GpaPageLayout title={title} backTab={backTab}>{children}</GpaPageLayout>;
}
