// M-2 Motorway Rush - DLIMS driving-test yard (port of the browser game's public/js/ltest.js).
// A self-contained actor: builds a test yard well away from the motorway, puts the player's car in the start box,
// runs the traffic-police rules (cones, yellow line, time, hesitation, reversing, stop boxes) and draws its own HUD.
// Opened from the title menu with L; the director pauses all race systems while it is open (AM2Director::bTestMode).
#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "M2DrivingTest.generated.h"

class AM2Director;
class AHUD;
class UCanvas;
class UBoxComponent;
class UStaticMeshComponent;
class UMaterialInterface;
class UMaterialInstanceDynamic;

UENUM()
enum class EM2TestKind : uint8 { LShape, Parallel, Bay, Slalom, ThreePoint, Count };

UENUM()
enum class EM2TestDiff : uint8 { Standard, Official, Real, Count };

UENUM()
enum class EM2TestPhase : uint8 { Off, Picker, Running, Result };

/** One traffic cone: a box body (physics once knocked) with the cone, stripe and base as visuals. */
USTRUCT()
struct FM2TestCone
{
	GENERATED_BODY()

	UPROPERTY()
	TObjectPtr<UBoxComponent> Body;

	UPROPERTY()
	TArray<TObjectPtr<UStaticMeshComponent>> Parts;

	double X = 0, Z = 0;      // test-space position (see the .cpp: browser-game metres, x right, z back)
	bool bHit = false;
};

UCLASS()
class AM2DrivingTest : public AActor
{
	GENERATED_BODY()

public:
	AM2DrivingTest();
	virtual void Tick(float DeltaSeconds) override;

	/** Called by the director (L on the title screen): builds the yard, moves the car there, shows the test picker. */
	void Open(AM2Director* InDirector);
	/** Back to the motorway title screen. */
	void Close();
	bool IsOpen() const { return Phase != EM2TestPhase::Off; }

	/** Drawn by AM2HUD instead of the race HUD while the yard is open. */
	void DrawHUD(AHUD* Hud, UCanvas* InCanvas);

	// ---- rule tables (same numbers as the browser game) ----
	struct FDiff { double Width, ArmWidth, ConeStep; float Time, Hesitate; double BoxPad; const TCHAR* Name; const TCHAR* Label; };
	struct FTestDef { const TCHAR* Name; const TCHAR* Short; int32 Stages; bool bAllowAdjust; double ExaminerX, ExaminerZ; };
	static const FDiff Diffs[(int32)EM2TestDiff::Count];
	static const FTestDef Tests[(int32)EM2TestKind::Count];

private:
	struct FTRect { double X1 = 0, Z1 = 0, X2 = 0, Z2 = 0; };
	struct FZones
	{
		double Hw = 0, ArmW = 0, ZTop = 0, ZInner = 0, XEnd = 0, ZStart = 11.0;
		double LaneL = 0, LaneR = 0, BayW = 0, BayL = 0, Sw = 0, Rhw = 0;
		FTRect Start, End, Pull, Bay, Turn;
	};
	struct FMapLine { double X1, Z1, X2, Z2; FLinearColor Color; };
	struct FMapZone { FTRect R; FLinearColor Color; };

	const FDiff& Diff() const { return Diffs[(int32)DiffSel]; }
	const FTestDef& Test() const { return Tests[(int32)Kind]; }
	FZones Zones() const;
	static double SlalomCenterX(double Z);

	// yard building
	void BuildYard();
	void BuildTrack();
	void ClearTrack();
	void AddLine(double X1, double Z1, double X2, double Z2, const FLinearColor& Color, double WidthM = 0.12);
	void AddZone(const FTRect& R, const FLinearColor& Color);
	void AddConeRow(double X1, double Z1, double X2, double Z2, double Step);
	void AddCone(double X, double Z);
	void AddLabel(const FString& Text, double X, double Z, float YawRad, const FColor& Color, float SizeCm = 70.f);
	void PlaceBarriers(double X1, double Z1, double X2, double Z2);
	UStaticMeshComponent* AddBox(const FVector& WorldCentre, const FVector& SizeCm, float YawDeg, UMaterialInterface* Mat, bool bCollide, bool bTrack);
	FVector ToWorld(double X, double Z, double HeightCm = 0) const;
	UMaterialInstanceDynamic* Mat(const FLinearColor& C, float Rough = 0.6f, float Emissive = 0.f);

	// test flow
	void StartTest();
	void ResetCarPose();
	void ReachEndBox();
	void FinishTest(bool bPassed, const FString& Reason);
	void StepRules(float Dt);
	void UpdateCones(float Dt);
	void KnockCone(FM2TestCone& C, double NX, double NZ);
	bool CarInLane(const FZones& Zn) const;
	bool CarInside(const FTRect& R) const;
	bool NudgeIfPartial(const FTRect& R, const TCHAR* Label);
	void ReadCar();
	void MeasureCar();
	void Toast(const FString& Msg, bool bGood = false);
	void ExaminerSays(const FString& Msg);
	FString StartPrompt() const;
	FString TimeText(float T) const;
	void PlaySnd(const TCHAR* Name, float Volume = 1.f, float Pitch = 1.f);

	// input
	void OnEnterKey();
	void OnEscKey();
	void OnUpKey();
	void OnDownKey();
	void OnLeftKey();
	void OnRightKey();
	void OnRetryKey();
	void OnNextKey();
	void OnCamKey();
	void OnNum1() { PickTest(0); }
	void OnNum2() { PickTest(1); }
	void OnNum3() { PickTest(2); }
	void OnNum4() { PickTest(3); }
	void OnNum5() { PickTest(4); }
	void PickTest(int32 I);
	void BindTestKeys();

	// HUD
	void Text(const FString& S, float X, float Y, const FLinearColor& C, float Scale = 1.f, bool bCenter = false, bool bBig = false);
	void Panel(float X, float Y, float W, float H, const FLinearColor& C);
	void DrawPicker();
	void DrawRunning();
	void DrawResult();
	void DrawMinimap(float X, float Y, float Size);

	UPROPERTY()
	TObjectPtr<AM2Director> Director;

	UPROPERTY()
	TArray<TObjectPtr<UStaticMeshComponent>> YardParts;    // pad, walls, ground: built once
	// realism: automatic-gearbox creep and a yard speed governor
	float CreepSet = 0.f;
	void UpdateCreep(class UChaosWheeledVehicleMovementComponent* M);
	void AddParkedCar(const TCHAR* Key, float LengthM, double X, double Z, float YawDeg);

	UPROPERTY()
	TArray<TObjectPtr<USceneComponent>> TrackParts;        // lines, zones, labels, barriers: rebuilt per test

	UPROPERTY()
	TArray<FM2TestCone> Cones;

	UPROPERTY()
	TMap<FString, TObjectPtr<UMaterialInstanceDynamic>> Mats;

	TArray<FMapLine> MapLines;
	TArray<FMapZone> MapZones;

	// selection / state
	EM2TestKind Kind = EM2TestKind::LShape;
	EM2TestDiff DiffSel = EM2TestDiff::Standard;
	EM2TestPhase Phase = EM2TestPhase::Off;
	bool bYardBuilt = false;
	bool bInputBound = false;
	FVector Origin = FVector::ZeroVector;
	double Fit = 1.0;                 // the yard is scaled up for cars bigger than the browser game's Mehran
	double CarL = 4.4, CarW = 1.9;    // real car size (m)
	double CarLn = 3.4, CarWn = 1.55; // car size in test space (real / Fit)
	FVector LocalCentre = FVector::ZeroVector;
	int32 CamLevel = 1;

	// live car pose in test space
	double CX = 0, CZ = 0;            // centre
	double FX = 0, FZ = -1;           // forward unit vector
	double RX = 1, RZ = 0;            // right unit vector
	float Speed = 0;                  // signed m/s, + forward

	// run state
	int32 Stage = 1;
	float Elapsed = 0;
	int32 ConesHit = 0;
	float PendingFail = 0;
	FString PendingReason;
	bool bFinished = false;
	bool bPassed = false;
	FString ResultReason;
	float ResultTimer = 0;
	float StillTime = 0;
	bool bMoved = false;
	bool bTimeWarned = false;
	int32 RevCorrections = 0;
	bool bRevCorrecting = false;
	float NudgeCooldown = 0;
	float RevBeep = 0;
	float StartGrace = 0;
	FString ToastText;
	bool bToastGood = false;
	float ToastTimer = 0;
	FString Examiner;
	int32 Banner = 0;                 // 0 normal, 1 reverse stage, 2 danger
	TArray<bool> Passed;              // per test, this session

	// HUD scratch
	UCanvas* Canvas = nullptr;
	AHUD* HudRef = nullptr;
	float U = 1.f;
	float Clock = 0;
};
