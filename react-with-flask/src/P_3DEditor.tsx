import 'bootstrap/dist/css/bootstrap.min.css';
import SceneCanvas from './components/P_3DEditor/Scene/SceneCanvas';
import useSceneKeyboardShortcuts from './components/P_3DEditor/useSceneKeyboardShortcuts';
import { Chrome3D } from './components/P_3DEditor/Chrome/Chrome3D';
import Header3D from './components/P_3DEditor/Chrome/Header3D';
import Footer3D from './components/P_3DEditor/Chrome/Footer3D';
import Toolbar3D from './components/P_3DEditor/Chrome/Toolbar3D';
import Panels3DHost from './components/P_3DEditor/Chrome/Panels3D';

/** The 3D editor page: the 3D view with the same chrome layout as the 2D editor (header, footer, toolbar, floating panels), without the glass effect: only blur
 *  (see `components/P_3DEditor/Chrome/` and `styles/chrome3d.css`). */
function P_3DEditor() {
  useSceneKeyboardShortcuts();

  return (
    <Chrome3D header={<Header3D />} footer={<Footer3D />} toolbar={<Toolbar3D />} panels={<Panels3DHost />}>
      <SceneCanvas />
    </Chrome3D>
  );
}

export default P_3DEditor;
