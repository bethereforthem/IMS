package rw.gov.ims.domain;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.Getter;
import lombok.Setter;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * The extended civil profile the Investigation Report Form collects but the
 * {@code suspects} registry has nowhere to store.
 *
 * <p>A 1:1 side table rather than 30 more columns on {@code suspects}: the registry is
 * the identity spine that dozens of routes select from, and widening it would change
 * the shape of every existing suspect response.
 *
 * <p>The National ID is deliberately <strong>not</strong> duplicated here —
 * {@code suspects.national_id_hash} remains the only place an NID is held, and only
 * ever as a SHA-256 digest.
 *
 * <p>{@code field_sources} carries per-field origin ({@code SOURCE} vs
 * {@code TEST_DATA}). That is what stops a value generated for testing from reading as
 * an institutional record, so it is a safety property rather than metadata.
 */
@Entity
@Table(name = "person_profiles")
@Getter
@Setter
public class PersonProfile {

    @Id
    @Column(name = "suspect_id", updatable = false, nullable = false)
    private UUID suspectId;

    @Column(name = "party_status")
    private String partyStatus;

    @Column(name = "father_name")
    private String fatherName;

    @Column(name = "mother_name")
    private String motherName;

    @Column(name = "spouse_name")
    private String spouseName;

    @Column(name = "birth_country")
    private String birthCountry;

    @Column(name = "birth_province")
    private String birthProvince;

    @Column(name = "birth_district")
    private String birthDistrict;

    @Column(name = "birth_sector")
    private String birthSector;

    @Column(name = "birth_cell")
    private String birthCell;

    @Column(name = "birth_village")
    private String birthVillage;

    @Column(name = "residence_country")
    private String residenceCountry;

    @Column(name = "residence_province")
    private String residenceProvince;

    @Column(name = "residence_district")
    private String residenceDistrict;

    @Column(name = "residence_sector")
    private String residenceSector;

    @Column(name = "residence_cell")
    private String residenceCell;

    @Column(name = "residence_village")
    private String residenceVillage;

    @Column(name = "domicile_country")
    private String domicileCountry;

    @Column(name = "domicile_province")
    private String domicileProvince;

    @Column(name = "domicile_district")
    private String domicileDistrict;

    @Column(name = "domicile_sector")
    private String domicileSector;

    @Column(name = "domicile_cell")
    private String domicileCell;

    @Column(name = "domicile_village")
    private String domicileVillage;

    @Column(name = "telephone")
    private String telephone;

    @Column(name = "email")
    private String email;

    @Column(name = "alternative_contact")
    private String alternativeContact;

    @Column(name = "marital_status")
    private String maritalStatus;

    @Column(name = "profession")
    private String profession;

    @Column(name = "education_level")
    private String educationLevel;

    @Column(name = "number_of_children")
    private String numberOfChildren;

    @Column(name = "properties")
    private String properties;

    @Column(name = "health_status")
    private String healthStatus;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "field_sources", nullable = false)
    private JsonNode fieldSources;

    @Column(name = "source_references")
    private String[] sourceReferences;

    /** SOURCE | MIXED | TEST_DATA. */
    @Column(name = "data_source", nullable = false)
    private String dataSource = "TEST_DATA";

    @Column(name = "generated_at")
    private OffsetDateTime generatedAt;

    @Column(name = "created_at")
    private OffsetDateTime createdAt;

    @Column(name = "updated_at")
    private OffsetDateTime updatedAt;
}
