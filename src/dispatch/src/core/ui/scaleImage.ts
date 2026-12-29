export async function scaleImage(file: File, square: boolean) {
  if (!['image/jpeg', 'image/png'].includes(file.type) || file.size > 8 * 1024 * 1024)
    throw new Error('Choose a PNG or JPEG up to 8 MB.')
  const raster = await createImageBitmap(file)
  try {
    const ratio = Math.min(1, (square ? 320 : 960) / raster.width, 320 / raster.height)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(raster.width * ratio))
    canvas.height = Math.max(1, Math.round(raster.height * ratio))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Image preview unavailable.')
    context.drawImage(raster, 0, 0, canvas.width, canvas.height)
    const limit = square ? 90000 : 227000
    const png = canvas.toDataURL('image/png')
    if (png.length <= limit) return png
    context.globalCompositeOperation = 'destination-over'
    context.fillStyle = 'white'
    context.fillRect(0, 0, canvas.width, canvas.height)
    const jpeg = canvas.toDataURL('image/jpeg', 0.85)
    if (jpeg.length > limit) throw new Error('Try a smaller image.')
    return jpeg
  } finally {
    raster.close()
  }
}
