package handler

import (
	"net/http"

	"github.com/gin-gonic/gin"
)

const multipartOverheadBytes int64 = 1 << 20

func limitMultipartBody(c *gin.Context, maxSizeMB int) {
	if maxSizeMB <= 0 {
		maxSizeMB = 32
	}
	limit := int64(maxSizeMB)*(1<<20) + multipartOverheadBytes
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, limit)
}
