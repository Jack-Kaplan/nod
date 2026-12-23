#!/bin/sh
[ -r /tmp ] && exec /usr/bin/soffice "$@"
exec 9<"${TMPDIR:?}"
export OSL_SOCKET_PATH=/proc/self/fd/9
set -- "-env:UserInstallation=file://$HOME/.config/libreoffice/4" "$@"
/usr/lib/libreoffice/program/soffice.bin "$@"
status=$?
[ "$status" = 81 ] || exit "$status"
exec /usr/lib/libreoffice/program/soffice.bin "$@"
