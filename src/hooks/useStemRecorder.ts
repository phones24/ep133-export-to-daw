import { useEffect, useRef, useState } from 'preact/hooks';
import { recordStems, restoreScratchProject, ScratchBackup, StemsOptions } from '~/lib/stems';
import { AbortError } from '~/lib/utils';

export class GroupAudioError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GroupAudioError';
  }
}

function downloadBackup(backup: ScratchBackup) {
  const blob = new Blob([new Uint8Array(backup.data)], { type: 'application/x-tar' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');

  link.href = url;
  link.download = `ep133-project-${String(backup.projectId).padStart(2, '0')}-backup.tar`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function getMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function useStemRecorder() {
  const [isBusy, setIsBusy] = useState(false);
  const [backup, setBackup] = useState<ScratchBackup | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const backupRef = useRef<ScratchBackup | null>(null);

  useEffect(() => {
    if (!isBusy) {
      return;
    }

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };

    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isBusy]);

  const record = async (options: Omit<StemsOptions, 'onBackup'>) => {
    backupRef.current = null;
    setWarnings([]);
    setIsBusy(true);

    try {
      const outcome = await recordStems({
        ...options,
        onBackup: (newBackup) => {
          backupRef.current = newBackup;
          downloadBackup(newBackup);
        },
      });

      setBackup(outcome.scratchRestored ? null : backupRef.current);

      if (outcome.error instanceof AbortError) {
        throw outcome.error;
      }

      if (outcome.clips.length === 0) {
        throw new GroupAudioError(outcome.error?.message || 'No audio was recorded.');
      }

      const newWarnings: string[] = [];
      if (outcome.error) {
        console.error(outcome.error);
        newWarnings.push(outcome.error.message);
      }
      if (outcome.missing.length > 0) {
        newWarnings.push(`Not recorded: ${outcome.missing.join(', ')}`);
      }
      if (outcome.silent.length > 0) {
        newWarnings.push(`Recorded, but silent: ${outcome.silent.join(', ')}`);
      }
      setWarnings(newWarnings);

      return outcome.clips;
    } finally {
      setIsBusy(false);
    }
  };

  const restore = async () => {
    if (!backup) {
      return;
    }

    setIsBusy(true);

    try {
      await restoreScratchProject(backup);
      setBackup(null);
      setWarnings([]);
    } catch (error) {
      console.error(error);
      setWarnings([getMessage(error)]);
    } finally {
      setIsBusy(false);
    }
  };

  return {
    record,
    restore,
    isBusy,
    warnings,
    unrestoredProjectId: backup?.projectId ?? null,
  };
}

export default useStemRecorder;
