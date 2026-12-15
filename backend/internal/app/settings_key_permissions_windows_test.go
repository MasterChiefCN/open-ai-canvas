package app

import (
	"golang.org/x/sys/windows"
	"testing"
	"unsafe"
)

// Windows 的可写文件即使只允许当前用户访问，os.Stat 也会显示 0666。
// 检查真实访问控制表，避免把未设置 DACL 的文件当成受保护文件。
func checkSettingsKeyPermissions(t *testing.T, path string) {
	t.Helper()
	sd, err := windows.GetNamedSecurityInfo(path, windows.SE_FILE_OBJECT, windows.DACL_SECURITY_INFORMATION)
	if err != nil {
		t.Fatal(err)
	}
	acl, _, err := sd.DACL()
	if err != nil || acl == nil {
		t.Fatalf("missing key DACL: %v", err)
	}
	for i := uint32(0); i < uint32(acl.AceCount); i++ {
		var ace *windows.ACCESS_ALLOWED_ACE
		if err = windows.GetAce(acl, i, &ace); err != nil {
			t.Fatal(err)
		}
		if ace.Header.AceType != windows.ACCESS_ALLOWED_ACE_TYPE {
			continue
		}
		sid := (*windows.SID)(unsafe.Pointer(&ace.SidStart))
		if (sid.IsWellKnown(windows.WinWorldSid) || sid.IsWellKnown(windows.WinBuiltinUsersSid) || sid.IsWellKnown(windows.WinAuthenticatedUserSid)) && ace.Mask&(windows.FILE_READ_DATA|windows.FILE_WRITE_DATA) != 0 {
			t.Fatal("key accessible to other users")
		}
	}
}
