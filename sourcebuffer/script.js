const video = document.querySelector("video");
const load = document.querySelector("#load");
const status = document.querySelector("#load-status");

const assetURL = "frag_bunny.mp4";
// Need to be specific for Blink regarding codecs
const mimeCodec = 'video/mp4; codecs="avc1.42E01E, mp4a.40.2"';
let objectURL;

function setStatus(message) {
  status.textContent = message;
}

function resetVideo() {
  video.pause();
  video.removeAttribute("src");
  video.load();

  if (objectURL) {
    URL.revokeObjectURL(objectURL);
    objectURL = undefined;
  }
}

function loadVideo() {
  if (
    typeof MediaSource === "undefined" ||
    !MediaSource.isTypeSupported(mimeCodec)
  ) {
    setStatus("This browser does not support the video format used by this example.");
    return;
  }

  resetVideo();
  load.disabled = true;
  setStatus("Loading video…");

  try {
    const mediaSource = new MediaSource();
    objectURL = URL.createObjectURL(mediaSource);
    video.src = objectURL;
    mediaSource.addEventListener(
      "sourceopen",
      () => void sourceOpen(mediaSource),
      { once: true }
    );
  } catch {
    showLoadError();
  }
}

async function sourceOpen(mediaSource) {
  try {
    const sourceBuffer = mediaSource.addSourceBuffer(mimeCodec);
    const response = await fetch(assetURL);

    if (!response.ok) {
      throw new Error(`Video request failed with status ${response.status}.`);
    }

    const buffer = await response.arrayBuffer();
    if (buffer.byteLength === 0) {
      throw new Error("The video file is empty.");
    }

    sourceBuffer.addEventListener(
      "updateend",
      () => {
        mediaSource.endOfStream();
        setStatus("Video loaded successfully.");
        load.disabled = false;
        Promise.resolve(video.play()).catch(() => {
          setStatus("Video loaded. Press play to start.");
        });
      },
      { once: true }
    );
    sourceBuffer.appendBuffer(buffer);
  } catch {
    showLoadError();
  }
}

function showLoadError() {
  resetVideo();
  load.disabled = false;
  setStatus("Unable to load the video. Check the file and try again.");
}

load.addEventListener("click", loadVideo);
