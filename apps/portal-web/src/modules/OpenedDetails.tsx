import {useState, type ComponentPropsWithoutRef, type ReactNode} from 'react';

type Props = Omit<ComponentPropsWithoutRef<'details'>, 'children' | 'onToggle'> & {
  summary: ReactNode;
  // A section with nested disclosures can keep their summaries available to deep links.
  children: ReactNode | ((visited: boolean) => ReactNode);
};

export function OpenedDetails({summary, children, ...props}: Props) {
  const [visited, setVisited] = useState(Boolean(props.open));
  if (props.open && !visited) setVisited(true);
  return <details {...props} onToggle={event => {
    if (event.currentTarget.open) setVisited(true);
  }}>
    {summary}
    {typeof children === 'function' ? children(visited) : visited && children}
  </details>;
}
