import type { ReactNode } from 'react';
import GpaPageLayout from '@/components/gpa/GpaPageLayout';

export default function GpaPage({ children }: { children: ReactNode }) {
  return <GpaPageLayout>{children}</GpaPageLayout>;
}
