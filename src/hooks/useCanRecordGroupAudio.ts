import { useAtomValue } from 'jotai';
import { droppedBackupFileAtom } from '~/atoms/droppedProjectFile';
import { projectIdAtom } from '~/atoms/project';
import { SKU_EP133 } from '~/lib/constants';
import useDevice from './useDevice';

function useCanRecordGroupAudio() {
  const { device } = useDevice();
  const projectId = Number(useAtomValue(projectIdAtom));
  const droppedBackupFile = useAtomValue(droppedBackupFileAtom);

  return device?.sku === SKU_EP133 && !droppedBackupFile && projectId >= 1 && projectId <= 9;
}

export default useCanRecordGroupAudio;
