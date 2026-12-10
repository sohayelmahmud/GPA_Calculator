import SheetDialog from './SheetDialog';
import { EmptyState } from '../shared';

export default function TabBarCustomizerSheet({ onClose }: { onClose: () => void }) {
  return (
    <SheetDialog title="Tab bar" description="Customize the tabs at the bottom of your screen." onClose={onClose}>
      <EmptyState>Tab bar customization will be available here in a future update.</EmptyState>
    </SheetDialog>
  );
}
