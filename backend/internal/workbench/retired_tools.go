package workbench

import (
	_ "embed"
	"encoding/json"
	"strings"

	"yingce/backend/internal/kernel"
	"yingce/backend/internal/model"
)

//go:embed seed/retired-drama-keys.txt
var retiredDramaKeys string

var retiredDramaIDs, retiredDramaImportKeys = retiredDramaIdentities()

func retiredDramaIdentities() (map[string]bool, map[string]bool) {
	ids, importKeys := make(map[string]bool), make(map[string]bool)
	for _, key := range strings.Fields(retiredDramaKeys) {
		ids[builtinCatalogID("tool/"+key)] = true
		importKeys["catalog-2026-10-"+key] = true
	}
	return ids, importKeys
}

func isRetiredWorkbenchTool(item model.WorkbenchTool) bool {
	switch item.CategoryID {
	case "drama-character", "drama-scene", "storyboard":
		return true
	}
	if strings.Contains(item.Name, "短剧") || strings.Contains(item.Name, "漫剧") || retiredDramaIDs[item.ID] {
		return true
	}
	// Older imports have generated IDs and carry the catalog identity in capability.
	var capability struct {
		SeedKey string `json:"catalogSeedKey"`
	}
	return json.Unmarshal([]byte(item.CapabilityJSON), &capability) == nil && retiredDramaImportKeys[capability.SeedKey]
}

func (s *Service) editableTool(id string) (*model.WorkbenchTool, error) {
	if isFreeCreationID(id) {
		return nil, kernel.BadAuthRequest("自由创作入口仅支持更换封面")
	}
	item, err := s.repo.WorkbenchTool(id)
	if err != nil {
		return nil, err
	}
	if isRetiredWorkbenchTool(*item) {
		return nil, kernel.BadAuthRequest("该工作台工具已移除")
	}
	return item, nil
}
