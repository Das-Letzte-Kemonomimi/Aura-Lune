import { useBigScreenProps, type UseBigScreenPropsOptions } from '../../hooks/useBigScreenProps';
import { BigScreenView } from './BigScreenView';

/** The big screen with its props, which are put together only while it is open. */
export function BigScreenHost({ options }: { options: UseBigScreenPropsOptions }) {
  return <BigScreenView {...useBigScreenProps(options)} />;
}
