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
const zones = Intl.supportedValuesOf?.('timeZone') ?? [];
export function TimeZonePicker({
  savedZone,
  ...props
}: {
  value: string;
  savedZone?: string;
  disabled?: boolean;
  labelledBy: string;
  onChange(value: string): void;
}) {
  const choices = [...new Set([savedZone ?? props.value, props.value, 'UTC', ...zones])].sort();
  return (
    <SearchPicker
      {...props}
      options={choices.map((zone) => ({
        value: zone,
        label: zone.replaceAll('_', ' '),
      }))}
      labels={timeZoneLabels}
    />
  );
}
