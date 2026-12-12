import { workspaceText } from '../strings/workspace';
import { SearchPicker } from '../design/search-picker';
const timeZoneLabels = {
  choose: workspaceText.chooseTimeZone,
  search: workspaceText.searchTimeZones,
  placeholder: workspaceText.searchCityOrTimeZone,
  clear: workspaceText.clearTimeZoneSearch,
  list: workspaceText.timeZones,
  empty: workspaceText.noTimeZonesFound,
};
export function TimeZonePicker({
  zones,
  ...props
}: {
  value: string;
  zones: string[];
  disabled?: boolean;
  labelledBy: string;
  onChange(value: string): void;
}) {
  return (
    <SearchPicker
      {...props}
      options={zones.map((zone) => ({
        value: zone,
        label: zone.replaceAll('_', ' '),
      }))}
      labels={timeZoneLabels}
    />
  );
}
