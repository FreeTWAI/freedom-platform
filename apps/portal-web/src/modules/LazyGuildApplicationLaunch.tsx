import {lazy, Suspense, type ComponentProps} from 'react';
import type {LaunchFlow} from './GuildApplicationLaunchFlow';

// Only actual command entry (explicit launch or persisted receipt restoration) requests the writer.
const CommandFlow = lazy(() => import('./GuildApplicationLaunchFlow').then(module => ({default: module.LaunchFlow})));
export function LazyLaunchFlow(props: ComponentProps<typeof LaunchFlow>) {
  return <Suspense fallback={<div className="stack"><p role="status">正在載入啟動工具…</p><button type="button" className="btn btn-ghost btn-small" onClick={props.onClose}>取消</button></div>}>
    <CommandFlow {...props}/>
  </Suspense>;
}
