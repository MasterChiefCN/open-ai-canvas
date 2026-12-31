package main

import (
	"os"
	paymentplugins "yingce/backend/payment-plugins"
)

func main() {
	provider := paymentplugins.NewWeChatJSAPIProvider(nil, "https://api.mch.weixin.qq.com")
	if err := paymentplugins.RunRPC(provider, os.Stdin, os.Stdout); err != nil {
		os.Exit(1)
	}
}
