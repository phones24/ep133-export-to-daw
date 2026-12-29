import { useAtomValue } from 'jotai';
import { useMemo } from 'preact/hooks';
import { projectIdAtom } from '~/atoms/project';
import { planStemPasses } from '~/lib/stems/soloProject';
import useProject from './useProject';

function useGroupAudioPasses(allScenes: boolean, selectedScenes: string[]) {
  const projectId = useAtomValue(projectIdAtom);
  const { data } = useProject(projectId);

  return useMemo(() => {
    if (!data) {
      return [];
    }

    return planStemPasses(
      data.scenes.filter((scene) => allScenes || selectedScenes.includes(scene.name)),
      data.pads,
      ['a', 'b', 'c', 'd'],
      () => data.scenesSettings.timeSignature,
    );
  }, [data, allScenes, selectedScenes]);
}

export default useGroupAudioPasses;
