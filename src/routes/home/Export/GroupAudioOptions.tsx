import { useAtomValue } from 'jotai';
import { useEffect } from 'preact/hooks';
import { useFormContext, useWatch } from 'react-hook-form';
import { projectIdAtom } from '~/atoms/project';
import CheckboxField from '~/components/form/CheckboxField';
import SelectField from '~/components/form/SelectField';
import CheckBox from '~/components/ui/CheckBox';
import useCanRecordGroupAudio from '~/hooks/useCanRecordGroupAudio';
import useGroupAudioPasses from '~/hooks/useGroupAudioPasses';
import useProject from '~/hooks/useProject';
import { estimateStemsSeconds } from '~/lib/stems';
import { ExportFormValues } from './exportFormSchema';

const PROJECT_SLOTS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

const TITLE = 'Record real audio of each group';
const HELPER_TEXT =
  'Records every group from the device over USB, with effects, and adds it as audio tracks. The MIDI tracks are still there, but muted. Needs a connected EP-133 with OS 2.5 or newer.';

function GroupAudioOptions({ disabled }: { disabled: boolean }) {
  const { control, setValue } = useFormContext<ExportFormValues>();
  const recordGroupAudio = useWatch({ control, name: 'recordGroupAudio' });
  const allScenes = useWatch({ control, name: 'allScenes' });
  const selectedScenes = useWatch({ control, name: 'selectedScenes' });
  const scratchProjectId = useWatch({ control, name: 'scratchProjectId' });
  const projectId = useAtomValue(projectIdAtom);
  const { data } = useProject(projectId);
  const canRecord = useCanRecordGroupAudio();

  const passes = useGroupAudioPasses(allScenes, selectedScenes);

  useEffect(() => {
    if (scratchProjectId === projectId) {
      setValue('scratchProjectId', '');
    }
  }, [scratchProjectId, projectId]);

  const minutes = Math.ceil(estimateStemsSeconds(passes, data?.settings.bpm || 120) / 60);

  return (
    <div className="flex flex-col gap-2">
      {canRecord ? (
        <CheckboxField<ExportFormValues>
          name="recordGroupAudio"
          title={TITLE}
          disabled={disabled}
          helperText={HELPER_TEXT}
        />
      ) : (
        <CheckBox
          checked={false}
          onChange={() => {}}
          title={TITLE}
          disabled={true}
          helperText={HELPER_TEXT}
        />
      )}

      {recordGroupAudio && canRecord && (
        <div className="ml-6 flex flex-col gap-2 text-sm max-w-100">
          <p>
            <strong>1.</strong> On the EP-133, set MIDI clock to IN: press SHIFT + ERASE, type 101,
            press ENTER.
          </p>
          <p>
            <strong>2.</strong> Pick an empty project slot. It is{' '}
            <strong>overwritten while recording</strong> and restored afterwards. Make a full backup
            with the EP Sample Tool first.
          </p>
          <SelectField<ExportFormValues>
            name="scratchProjectId"
            disabled={disabled}
            className="mr-auto"
          >
            <option value="">Select slot to overwrite</option>
            {PROJECT_SLOTS.filter((slot) => slot !== projectId).map((slot) => (
              <option key={slot} value={slot}>
                Project {slot}
              </option>
            ))}
          </SelectField>
          {!scratchProjectId && passes.length > 0 && (
            <p className="text-red-600">
              Select a slot to export, or untick this option to export without audio.
            </p>
          )}
          <p>
            {passes.length > 0
              ? `${passes.length} recordings in real time, about ${minutes} min. Don't touch the device meanwhile.`
              : 'The selected scenes have no notes to record, so only MIDI is exported.'}
          </p>
        </div>
      )}
    </div>
  );
}

export default GroupAudioOptions;
