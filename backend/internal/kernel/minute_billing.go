package kernel

import (
	"errors"
	"math/big"
)

// MinuteBillingAmount 用实测毫秒数折算分钟，只对应用倍率后的最终微积分向上取整。
func MinuteBillingAmount(unitPrice, durationMs, multiplierBPS int64) (int64, error) {
	if unitPrice < 0 || durationMs <= 0 || multiplierBPS <= 0 {
		return 0, errors.New("按分钟计费参数无效")
	}
	// 合法的大额单价乘时长和倍率后，中间结果可能超过 int64。
	const divisor = 60_000 * 10_000
	amount := big.NewInt(unitPrice)
	amount.Mul(amount, big.NewInt(durationMs))
	amount.Mul(amount, big.NewInt(multiplierBPS))
	amount.Add(amount, big.NewInt(divisor-1))
	amount.Quo(amount, big.NewInt(divisor))
	if !amount.IsInt64() {
		return 0, errors.New("按分钟计费金额超出上限")
	}
	return amount.Int64(), nil
}
