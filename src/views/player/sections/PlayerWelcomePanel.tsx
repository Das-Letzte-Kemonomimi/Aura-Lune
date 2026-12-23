import { AddMusicState, type AddMusicStateProps } from '../../../components/library/AddMusicState';
import { Button, Card } from '../../../components/ui';

export type PlayerWelcomePanelProps = Pick<AddMusicStateProps, 'loc' | 'scan' | 'onAddFolder' | 'onAddFiles'> & {
  onRunSetup: () => void;
};

/** Above the stage while the library is empty, for a listener who skipped the setup. */
export function PlayerWelcomePanel({ loc, onRunSetup, ...props }: PlayerWelcomePanelProps) {
  return (
    <Card variant="panel" padding="none">
      <AddMusicState
        {...props}
        loc={loc}
        title={loc.onboarding.addMusicTitle}
        description={loc.onboarding.musicDesc}
        extraAction={<Button onClick={onRunSetup}>{loc.onboarding.runSetup}</Button>}
        className="py-7"
      />
    </Card>
  );
}
