package app

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"yingce/backend/internal/model"
)

// 对象存储的非 faststart 视频可能在文件尾保存索引。仅在文件头探测失败时回退到完整文件。
func (s *Service) probeVideoToolSource(ctx context.Context, r *model.Resource) (mediaProbeInfo, error) {
	info, err := s.probeStoredResourceMedia(ctx, r)
	if errors.Is(err, errMediaProbeUnavailable) {
		return info, BadAuthRequest("服务器缺少 ffprobe，无法核验视频规格")
	}
	if r.Provider != "local" && (err != nil || info.Width == 0 || info.VideoDurationMs == 0 || info.FPS <= 0) {
		dir, e := os.MkdirTemp("", "video-probe-*")
		if e != nil {
			return info, e
		}
		defer os.RemoveAll(dir)
		path := filepath.Join(dir, "source")
		if e = s.copyVideoToolSource(ctx, r.UserID, r.ID, path); e != nil {
			return info, e
		}
		info, err = probeMediaFile(ctx, path)
	}
	if err != nil || info.Width == 0 || info.Height == 0 || info.VideoDurationMs <= 0 {
		return info, BadAuthRequest("无法核验视频流，请使用带有完整时长信息的 MP4、MOV 或 AVI")
	}
	return info, nil
}

func (s *Service) copyVideoToolSource(ctx context.Context, userID, id, path string) error {
	r, stream, err := s.OpenResource(userID, id)
	if err != nil {
		return err
	}
	defer stream.Close()
	stop := context.AfterFunc(ctx, func() { _ = stream.Close() })
	defer stop()
	f, err := os.Create(path)
	if err != nil {
		return err
	}
	n, err := io.Copy(f, io.LimitReader(stream, r.Size+1))
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if n != r.Size {
		return errors.New("视频源文件大小与资源记录不一致")
	}
	return closeErr
}

// 在 worker 首次发起上游请求前转码，任务快照仍指向原片，续查无需再次转码。
func (s *Service) prepareVideoToolMedia(ctx context.Context, userID string, input *canvasGenerationInput) error {
	protocol := input.Config.InterfaceType
	if protocol != subtitleProtocol && protocol != watermarkProtocol {
		return nil
	}
	if len(input.ReferenceVideos) != 1 {
		return errors.New("缺少擦除源视频")
	}
	src := &input.ReferenceVideos[0]
	if max(src.Width, src.Height) <= 2048 {
		return nil
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Minute)
	defer cancel()
	id := strings.TrimPrefix(src.StorageKey, "resource:")
	key, err := s.settingsEncryptionKey()
	if err != nil {
		return err
	}
	// 用户也能指定上传幂等键，不能接受用已知资源 ID 预占的转码缓存。
	mac := hmac.New(sha256.New, key)
	mac.Write([]byte("video-erase-2048-v1-" + userID + "-" + id))
	identity := hex.EncodeToString(mac.Sum(nil))
	cached, err := s.resourceForUploadKey(userID, normalizedResourceUploadKey([]string{identity}))
	if err != nil {
		return err
	}
	if cached == nil || cached.Status != model.ResourceStatusReady {
		dir, err := os.MkdirTemp("", "video-erase-*")
		if err != nil {
			return err
		}
		defer os.RemoveAll(dir)
		in, out := filepath.Join(dir, "source"), filepath.Join(dir, "scaled.mp4")
		if err = s.copyVideoToolSource(ctx, userID, id, in); err != nil {
			return err
		}
		scale := "scale=2048:-2"
		if src.Height > src.Width {
			scale = "scale=-2:2048"
		}
		cmd := hideCommandWindow(exec.CommandContext(ctx, "ffmpeg", "-nostdin", "-v", "error", "-protocol_whitelist", "file,pipe", "-i", in, "-map", "0:v:0", "-map", "0:a:0?", "-vf", scale, "-c:v", "libx264", "-crf", "18", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart", out))
		if err = cmd.Run(); err != nil {
			return errors.New("视频缩放失败，请检查 FFmpeg 或上传长边 2048 以内的视频")
		}
		info, err := probeMediaFile(ctx, out)
		if err != nil || info.VideoDurationMs <= 0 || max(info.Width, info.Height) > 2048 {
			return errors.New("缩放后的视频无法通过规格检查")
		}
		f, err := os.Open(out)
		if err != nil {
			return err
		}
		defer f.Close()
		stat, err := f.Stat()
		if err != nil {
			return err
		}
		cached, err = s.UploadResourceFile(userID, "scaled.mp4", stat.Size(), "video", info.Width, info.Height, info.VideoDurationMs, f, identity)
		if err != nil {
			return err
		}
	}
	*src = providerMedia{StorageKey: "resource:" + cached.ID, Name: "scaled.mp4", Type: "video/mp4", MimeType: "video/mp4", Bytes: cached.Size, Width: cached.Width, Height: cached.Height, DurationMs: cached.DurationMs}
	return nil
}

func (s *Service) videoToolResultDuration(task model.Task) (int64, error) {
	var result struct {
		Usage map[string]any `json:"usage"`
	}
	_ = json.Unmarshal([]byte(task.ResultJSON), &result)
	var info mediaProbeInfo
	if id, _ := taskOutputResource(task.ResultJSON, task.Type); id != "" {
		if r, err := s.repo.ResourceForUser(task.UserID, id); err == nil {
			info, _ = s.probeStoredResourceMedia(context.Background(), r)
		}
	}
	if task.Operation == VideoProcessingOperationEnhance {
		fps := info.FPS
		if fps == 0 {
			fps, _ = numericScalar(result.Usage["outputFps"])
		}
		var input struct {
			Config struct {
				Band string `json:"fpsBand"`
			} `json:"config"`
		}
		raw, err := s.decryptTaskInputJSON(task.InputJSON)
		if err != nil {
			return 0, err
		}
		if err = json.Unmarshal([]byte(raw), &input); err != nil {
			return 0, err
		}
		if fps > 0 && videoFPSBand(fps) != input.Config.Band {
			return 0, errors.New("增强成片帧率与报价档不符，请核对")
		}
	}
	if info.VideoDurationMs > 0 {
		return info.VideoDurationMs, nil
	}
	return 0, nil
}
