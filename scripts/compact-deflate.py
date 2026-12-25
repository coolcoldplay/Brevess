"""Optional release-only encoder. Install zopfli==0.2.3.post1 in a build venv."""
import struct
import sys
import zopfli.zlib

# One length-prefixed frame per entry. Return the raw DEFLATE payload,
# excluding the two-byte zlib header and four-byte Adler checksum.
source = sys.stdin.buffer
target = sys.stdout.buffer
while header := source.read(4):
    size, = struct.unpack('<I', header)
    data = source.read(size)
    if len(data) != size:
        raise ValueError('incomplete input frame')
    encoded = zopfli.zlib.compress(data, numiterations=5)[2:-4]
    target.write(struct.pack('<I', len(encoded)))
    target.write(encoded)
