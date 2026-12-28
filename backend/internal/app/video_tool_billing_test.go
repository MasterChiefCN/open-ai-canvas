package app

import (
	"testing"

	"yingce/backend/internal/model"
)

func TestVideoToolCompletedSettlement(t *testing.T) {
	s, db := newMediaRecoveryTestService(t)
	const hold = 282_037_500 // 15,042 ms × 1,125 积分/分钟
	admin := &model.User{ID: "admin", Role: model.UserRoleAdmin}
	review := ResolveBillingRequest{Action: "settle", Note: "核对成片时长"}
	for _, tc := range []struct {
		name, op, result string
		ms, amount       int64
		manual           bool
	}{
		{"sameBand", "enhance", `{"usage":{"outputFps":30,"outputDurationSeconds":15}}`, 15000, 281_250_000, false},
		{"crossBand", "enhance", `{"usage":{"outputFps":60,"outputDurationSeconds":15.043}}`, 15043, hold, false},
		{"longerSubtitle", subtitleOp, `{"usage":{"outputDurationSeconds":15.1}}`, 15100, hold, false},
		{"longerWatermark", watermarkOp, `{"usage":{"outputDurationSeconds":15.1}}`, 15100, hold, false},
		{"review", "enhance", `{"usage":{"outputFps":30,"outputDurationSeconds":15}}`, 15000, 281_250_000, true},
		{"missingDuration", "enhance", `{"usage":{"outputFps":30}}`, 0, 0, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			task := model.Task{
				ID: newID(), UserID: newID(), BillingOrderID: newID(), Type: "canvas_video",
				WorkbenchKind: WorkbenchKindVideo, Operation: tc.op, Status: model.TaskStatusSucceeded,
				InputJSON:  publicTaskInputJSON(`{"mode":"video","metadata":{"videoProcessing":true},"config":{"fpsBand":"le30"}}`),
				ResultJSON: tc.result,
			}
			order := model.BillingOrder{
				ID: task.BillingOrderID, TaskID: task.ID, UserID: task.UserID, IdempotencyKey: task.ID,
				Status: model.BillingStatusReserved, Capability: "video", Scene: tc.op, BillingMode: "per_minute",
				Quantity: 15042, UnitPriceMicrocredits: 1_125_000_000, MultiplierBasisPoints: 10_000,
				AmountMicrocredits: hold, ChargeLimitSet: true, ChargeLimitMicrocredits: hold,
				BillingCostSnapshot: model.BillingCostSnapshot{CostBillingMode: "per_minute", CostQuantity: 15042},
			}
			if tc.op == "enhance" {
				order.PriceSelectorJSON = `{"fpsBand":"le30","vquality":"1080p"}`
			}
			if err := db.Create(&task).Error; err != nil {
				t.Fatal(err)
			}
			if _, err := s.repo.AdjustCredits(task.UserID, admin.ID, hold, "test"); err != nil {
				t.Fatal(err)
			}
			if err := s.repo.ReserveBillingOrder(&order); err != nil {
				t.Fatal(err)
			}
			if tc.manual {
				if err := s.repo.MarkBillingUncertain(order.ID, "增强成片帧率与报价档不符，请核对"); err != nil {
					t.Fatal(err)
				}
				if _, err := s.ResolveBillingOrder(admin, order.ID, review); err != nil {
					t.Fatal(err)
				}
				if _, err := s.ResolveBillingOrder(admin, order.ID, review); err != nil {
					t.Fatalf("retrying the same resolution: %v", err)
				}
				for _, conflicting := range []ResolveBillingRequest{
					{Action: "settle", Note: "修改核对依据"},
					{Action: "refund", Note: review.Note},
				} {
					if _, err := s.ResolveBillingOrder(admin, order.ID, conflicting); err == nil {
						t.Fatalf("accepted a conflicting resolution: %+v", conflicting)
					}
				}
				var audits int64
				if err := db.Model(&model.AdminAuditEvent{}).Where("action = ? AND target_id = ?", "billing.resolve", order.UserID).Count(&audits).Error; err != nil || audits != 1 {
					t.Fatalf("resolution audits: %d, %v", audits, err)
				}
			} else if tc.ms == 0 {
				if err := s.terminalCoordinator().handleSuccess(&task); err == nil {
					t.Fatal("accepted missing duration")
				}
				if _, err := s.ResolveBillingOrder(admin, order.ID, review); err == nil {
					t.Fatal("review charged the full hold without output duration")
				}
				saved, err := s.repo.BillingOrder(order.ID)
				if err != nil || saved.Status != model.BillingStatusUncertain || saved.ActualAmountMicrocredits != 0 {
					t.Fatal(saved, err)
				}
				return
			} else {
				for range 2 {
					if handled, err := s.settleVideoProcessingBilling(task, ""); !handled || err != nil {
						t.Fatalf("settlement: %v, %v", handled, err)
					}
				}
			}
			saved, err := s.repo.BillingOrder(order.ID)
			if err != nil || saved.Status != model.BillingStatusSettled || saved.Quantity != tc.ms || saved.CostQuantity != tc.ms ||
				saved.UncappedAmountMicrocredits != tc.ms*18750 || saved.ActualAmountMicrocredits != tc.amount || saved.RefundedAmountMicrocredits != hold-tc.amount {
				t.Fatalf("settled order: %+v, %v", saved, err)
			}
			account, err := s.repo.CreditAccount(task.UserID)
			if err != nil || account.ReservedMicrocredits != 0 || account.AvailableMicrocredits != hold-tc.amount {
				t.Fatalf("account: %+v, %v", account, err)
			}
			var count int64
			if err := db.Model(&model.CreditLedgerEntry{}).Where("billing_order_id = ? AND type = ?", order.ID, model.CreditLedgerConsume).Count(&count).Error; err != nil || count != 1 {
				t.Fatalf("consumption entries: %d, %v", count, err)
			}
			var wantWarnings int64
			if tc.name == "crossBand" {
				wantWarnings = 1
			}
			if err := db.Model(&model.TaskLog{}).Where("task_id = ? AND level = ?", task.ID, "warn").Count(&count).Error; err != nil || count != wantWarnings {
				t.Fatalf("cross-band warnings: %d, %v", count, err)
			}
		})
	}
}
