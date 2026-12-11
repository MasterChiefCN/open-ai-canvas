package workbench

import (
	"encoding/json"
	"testing"

	"yingce/backend/internal/model"
)

func TestBuiltinCoverExistingCatalog(t *testing.T) {
	for _, item := range []model.WorkbenchTool{
		{ID: builtinCatalogID("tool/portrait-realism"), Kind: KindImage},
		{ID: "import", Kind: KindImage, CapabilityJSON: `{"catalogSeedKey":"catalog-2026-10-portrait-realism"}`},
	} {
		view := toolView(item, nil)
		if view.BuiltinCoverKey != "portrait-realism" || view.CoverURL != "/workbench-covers/portrait-realism.webp" {
			t.Fatalf("missing default for %s: %q %q", item.ID, view.BuiltinCoverKey, view.CoverURL)
		}
	}
}

func TestFreeCreationCoverPersistsAcrossSeedAndRestore(t *testing.T) {
	svc, db, _ := newWorkbenchTest(t)
	admin := &model.User{ID: "admin", Role: model.UserRoleAdmin}
	if err := svc.EnsureBuiltinCatalog(); err != nil {
		t.Fatal(err)
	}
	resource := model.Resource{ID: "custom-free", UserID: admin.ID, Kind: "image", Status: model.ResourceStatusReady}
	if err := db.Create(&resource).Error; err != nil {
		t.Fatal(err)
	}
	id := freeCreationIDs[KindVideo]
	if _, err := svc.UpdateTool(admin, id, ToolInput{CoverResourceID: resource.ID}); err != nil {
		t.Fatal(err)
	}
	if err := svc.EnsureBuiltinCatalog(); err != nil {
		t.Fatal(err)
	}
	check := func(want string) {
		t.Helper()
		tools, err := svc.PublicTools(KindVideo)
		if err != nil {
			t.Fatal(err)
		}
		for _, tool := range tools {
			if tool.FreeCreation {
				if tool.ID != id || tool.CoverURL != want || tool.BuiltinCoverKey != "free-video" {
					t.Fatalf("free entry: %#v", tool)
				}
				return
			}
		}
		t.Fatal("missing free entry")
	}
	check("/api/public/resources/custom-free")
	if _, err := svc.UpdateTool(admin, id, ToolInput{}); err != nil {
		t.Fatal(err)
	}
	check("/workbench-covers/free-video.webp")
}

func TestBuiltinCoverUploadAndRestoreOnCustomTool(t *testing.T) {
	input := ToolInput{Kind: KindImage, CategoryID: "product", Name: "新工具", CoverResourceID: "uploaded", Capability: json.RawMessage(`{"builtinCoverKey":"product-angle-set"}`)}
	item, err := normalizeTool(input)
	if err != nil {
		t.Fatal(err)
	}
	view := toolView(*item, nil)
	svc := Service{access: resourceAccessStub{}}
	if err := svc.attachToolMedia(&view); err != nil || view.CoverURL != "/api/public/resources/uploaded" || view.BuiltinCoverKey != "product-angle-set" {
		t.Fatalf("upload override: url=%q builtin=%q err=%v", view.CoverURL, view.BuiltinCoverKey, err)
	}
	input.CoverResourceID = ""
	item, err = normalizeTool(input)
	if err != nil {
		t.Fatal(err)
	}
	if got := toolView(*item, nil).CoverURL; got != "/workbench-covers/product-angle-set.webp" {
		t.Fatalf("restored cover = %q", got)
	}
	for _, invalid := range []string{"missing-cover", "free-video"} {
		input.Capability, _ = json.Marshal(map[string]string{"builtinCoverKey": invalid})
		if _, err := normalizeTool(input); err == nil {
			t.Fatalf("accepted invalid image cover %q", invalid)
		}
	}
}
