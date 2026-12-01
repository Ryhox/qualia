import { Bone, MathUtils, Object3D, Quaternion, Vector3 } from 'three';

const MAX_YAW = MathUtils.degToRad(70);
const MAX_PITCH = MathUtils.degToRad(32);
const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);

/**
 * Turns her head toward a point, on top of whatever clip is playing.
 * Run after the animation mixer (which rewrites the bone every frame).
 */
export class LookAt {
  private yaw = 0;
  private pitch = 0;
  private from = new Vector3();
  private dir = new Vector3();
  private bodyInv = new Quaternion();
  private parentQ = new Quaternion();
  private turn = new Quaternion();
  private tmpQ = new Quaternion();

  /** `body` faces +z; that is what "straight ahead" means. */
  constructor(private body: Object3D, private head: Bone) {}

  update(dt: number, target: Vector3 | null): void {
    this.body.updateWorldMatrix(true, true);
    this.body.getWorldQuaternion(this.bodyInv).invert();
    let yaw = 0;
    let pitch = 0;
    if (target) {
      this.head.getWorldPosition(this.from);
      this.dir.copy(target).sub(this.from).applyQuaternion(this.bodyInv);
      yaw = Math.atan2(this.dir.x, this.dir.z);
      // something behind her: do not twist the neck
      if (Math.abs(yaw) > 2.4) yaw = 0;
      else pitch = -Math.atan2(this.dir.y, Math.hypot(this.dir.x, this.dir.z));
      yaw = MathUtils.clamp(yaw, -MAX_YAW, MAX_YAW);
      pitch = MathUtils.clamp(pitch, -MAX_PITCH, MAX_PITCH);
    }
    const k = 1 - Math.exp(-dt * 5);
    this.yaw += (yaw - this.yaw) * k;
    this.pitch += (pitch - this.pitch) * k;
    if (Math.abs(this.yaw) + Math.abs(this.pitch) < 1e-3) return;

    // the turn is in body space; express it in the head's parent space
    this.turn.setFromAxisAngle(Y, this.yaw).multiply(this.tmpQ.setFromAxisAngle(X, this.pitch));
    this.head.parent!.getWorldQuaternion(this.parentQ).premultiply(this.bodyInv);
    this.tmpQ.copy(this.parentQ).invert().multiply(this.turn).multiply(this.parentQ);
    this.head.quaternion.premultiply(this.tmpQ);
  }
}
