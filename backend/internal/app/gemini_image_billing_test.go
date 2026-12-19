package app

import (
	"fmt"
	"strings"
	"testing"

	"yingce/backend/internal/imagebilling"
	"yingce/backend/internal/model"
)

func TestGeminiImageTokenEstimate(t *testing.T) {
	for _, tc := range []struct {
		key, resolution string
		want            int64
	}{
		{"gemini-nano-banana-3", "1K", 1120},
		{"gemini-nano-banana-3", "2k", 1680},
		{"gemini-nano-banana-3", "4K", 3780},
		{"gemini-3.1-flash-image-preview", "4K", 2520},
		{"gemini-3-pro-image", "2k", 1120},
		{"gemini-2.5-flash-image", "1k", 1290},
	} {
		input := map[string]any{"mode": "image", "config": map[string]any{
			"interfaceType": "gemini-image", "model": "alias", "providerModelKey": tc.key,
			"imageResolution": tc.resolution, "size": "16:9",
		}}
		est := estimateTaskBillingTokens(input, "image")
		if est.Err != nil || est.Image == nil || est.Image.ImageOutputTokens != tc.want {
			t.Fatalf("%s %s: %#v, %v", tc.key, tc.resolution, est.Image, est.Err)
		}
	}
}

func TestGeminiImageTokenSettlement(t *testing.T) {
	for _, tc := range []struct {
		name     string
		thoughts int64
	}{
		{"refund", 400},
		{"supplement", 1600},
	} {
		t.Run(tc.name, func(t *testing.T) { testGeminiImageTokenSettlement(t, tc.thoughts) })
	}
}

func testGeminiImageTokenSettlement(t *testing.T, thoughts int64) {
	t.Helper()
	s, db := imageBillingService(t)
	if err := db.AutoMigrate(&model.ApiCallLog{}, &model.SubscriptionPeriod{}, &model.CreditGrant{}, &model.BillingCreditAllocation{}); err != nil {
		t.Fatal(err)
	}
	const key = "gemini-nano-banana-3"
	prices := &model.ImageTokenPricing{
		TextInputPriceMicrocredits: 2_000_000, ImageInputPriceMicrocredits: 3_000_000,
		TextOutputPriceMicrocredits: 5_000_000, ImageOutputPriceMicrocredits: 9_000_000,
	}
	for _, row := range []any{
		&model.ChannelModel{ID: "gemini", ChannelID: "image-channel", Capability: "image", Protocol: model.ChannelInterfaceGeminiImage, ModelKey: key, ProviderModelKey: key, Enabled: true, PriceConfigured: true, PriceCurrency: "credits"},
		&model.ChannelModelPriceTier{ID: "gemini-tier", ChannelModelID: "gemini", SelectorKey: "{}", SelectorJSON: "{}", Resolution: "*", ProviderModelKey: key, BillingMode: "token", ImageTokenPricing: prices, Enabled: true, PriceConfigured: true, PriceVersion: 1},
		&model.CreditAccount{UserID: "image-user", AvailableMicrocredits: 100_000},
	} {
		if err := db.Create(row).Error; err != nil {
			t.Fatal(err)
		}
	}
	body := []byte(`{"contents":[{"parts":[{"text":"a cat"},{"inlineData":{"data":"` + strings.Repeat("a", 100_000) + `"}},{"fileData":{"fileUri":"test"}}]}],"generationConfig":{"imageConfig":{"imageSize":"2K","aspectRatio":"9:16"}}}`)
	intent, estimate, err := geminiImageProxyRequest(key, body)
	if err != nil || estimate.Image == nil || estimate.Image.InputImages != 2 || estimate.Image.TextInputTokens > 100 || estimate.Image.ImageOutputTokens != 1680 || intent.Operation != "image_to_image" {
		t.Fatalf("proxy estimate %#v, %v", estimate.Image, err)
	}
	order, err := s.newBillingOrderWithPriceTier("image-user", "", "test-gemini", "image-channel", key, "image", "generate", 1, estimate, "gemini-tier", intent)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.repo.ReserveBillingOrder(order); err != nil {
		t.Fatal(err)
	}
	if err := s.repo.MarkBillingRunning(order.ID); err != nil {
		t.Fatal(err)
	}
	log := model.ApiCallLog{ID: "gemini-log", BillingOrderID: order.ID, Capability: "image", Status: model.ApiCallStatusSucceeded, APICallProtocol: model.APICallProtocol{ProtocolProviderID: "gemini-image"}}
	s.EnrichAPICallLog(&log, []byte(fmt.Sprintf(`{"usageMetadata":{
		"promptTokenCount":1200, "promptTokensDetails":[{"modality":"IMAGE","tokenCount":1000},{"modality":"TEXT","tokenCount":200}],
		"candidatesTokenCount":1780,"candidatesTokensDetails":[{"modality":"TEXT","tokenCount":100},{"modality":"IMAGE","tokenCount":1680}],
		"thoughtsTokenCount":%d,"totalTokenCount":%d
	}}`, thoughts, 2980+thoughts)))
	if !log.UsageAvailable || log.InputTokens != 1200 || log.OutputTokens != 1780+thoughts || log.ImageTokenUsage == nil || log.ImageTokenUsage.TextOutputTokens != 100+thoughts {
		t.Fatalf("invalid Gemini usage %#v", log.ImageTokenUsage)
	}
	if err := db.Create(&log).Error; err != nil {
		t.Fatal(err)
	}
	if err := s.repo.SettleBillingOrder(order.ID, "req"); err != nil {
		t.Fatal(err)
	}
	settled, err := s.repo.BillingOrder(order.ID)
	want := 200*2 + 1000*3 + (100+thoughts)*5 + 1680*9
	if err != nil || settled.ActualAmountMicrocredits != want || settled.RefundedAmountMicrocredits != max(0, order.AmountMicrocredits-want) || settled.ImageTokenUsage == nil || settled.ImageTokenUsage.ImageOutputTokens != 1680 {
		t.Fatalf("settled order %#v, %v", settled, err)
	}
	var account model.CreditAccount
	if err := db.First(&account, "user_id = ?", "image-user").Error; err != nil || account.ReservedMicrocredits != 0 || account.AvailableMicrocredits != 100_000-want {
		t.Fatalf("unexpected account balance %#v, %v", account, err)
	}
}

func TestGeminiImageTokenValidation(t *testing.T) {
	s := &Service{}
	parse := func(body string) model.ApiCallLog {
		entry := model.ApiCallLog{Capability: "image", APIFormat: "gemini"}
		s.EnrichAPICallLog(&entry, []byte(body))
		return entry
	}
	const valid = `{"usageMetadata":{"promptTokenCount":10,"candidatesTokenCount":20,"candidatesTokensDetails":[{"modality":"IMAGE","tokenCount":20}],"totalTokenCount":30}}`
	log := parse(valid)
	if !log.UsageAvailable || log.ImageTokenUsage == nil || log.ImageTokenUsage.InputDetailsExplicit || log.ImageTokenUsage.TextOutputTokens != 0 {
		t.Fatalf("unexpected image-only usage %#v", log.ImageTokenUsage)
	}
	prices := &model.ImageTokenPricing{TextInputPriceMicrocredits: 1, ImageInputPriceMicrocredits: 2}
	if imagebilling.ValidateTokenUsage(log.ImageTokenUsage, prices, 1) == nil {
		t.Fatal("ambiguous reference price accepted")
	}
	prices.ImageInputPriceMicrocredits = 1
	if err := imagebilling.ValidateTokenUsage(log.ImageTokenUsage, prices, 1); err != nil {
		t.Fatal(err)
	}
	for _, invalid := range []string{
		`{"usage":{"input_tokens":10,"output_tokens":20}}`,
		`{"usageMetadata":{"promptTokenCount":10,"candidatesTokenCount":20},"usage":{"input_tokens":10,"output_tokens":20}}`,
		strings.Replace(valid, `"totalTokenCount":30`, `"totalTokenCount":31`, 1),
		strings.Replace(valid, `"totalTokenCount":30`, `"thoughtsTokenCount":-1`, 1),
		strings.Replace(valid, `"totalTokenCount":30`, `"thoughtsTokenCount":9223372036854775807`, 1),
		strings.Replace(valid, `"totalTokenCount":30`, `"promptTokensDetails":[{"modality":"TEXT","tokenCount":9}]`, 1),
		strings.Replace(valid, `"tokenCount":20`, `"tokenCount":20.5`, 1),
		strings.Replace(valid, `"tokenCount":20`, `"tokenCount":19`, 1),
		strings.Replace(valid, `"IMAGE"`, `"VIDEO"`, 1),
		strings.Replace(valid, `"tokenCount":20`, `"tokenCount":10},{"modality":"IMAGE","tokenCount":10`, 1),
	} {
		if e := parse(invalid); e.UsageAvailable || e.ImageTokenUsage != nil {
			t.Fatalf("accepted invalid usage %s", invalid)
		}
	}
}
