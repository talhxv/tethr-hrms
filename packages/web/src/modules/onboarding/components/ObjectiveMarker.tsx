/**
 * The "next objective" marker: a pulsing waypoint and a label. The welcome
 * intro teaches it, and the dashboard pins it on whatever the hire should do
 * next, so the two always read as the same thing.
 */
export const ObjectiveMarker = ({ label = 'Your next step' }: { readonly label?: string }) => (
  <span className="objective-marker">
    <span className="objective-waypoint" aria-hidden="true">
      <span className="objective-pulse" />
    </span>
    {label}
  </span>
);
